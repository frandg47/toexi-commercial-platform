import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { fetchAllSupabaseRows } from "@/utils/fetchAllSupabaseRows";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "@/components/ui/popover";
import { IconHistory, IconRefresh, IconCalendar } from "@tabler/icons-react";
import { format, startOfMonth, endOfMonth } from "date-fns";
import { es } from "date-fns/locale";
import { toast } from "sonner";
import CashRegisterHistory from "./CashRegisterHistory";
import CashRegisterDetail from "./CashRegisterDetail";
import DialogCloseCashRegister from "./DialogCloseCashRegister";

const PAGE_SIZE = 20;

export default function CashRegisterHistoryPanel() {
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const initialDateRange = useMemo(() => {
    const now = new Date();
    return { from: startOfMonth(now), to: endOfMonth(now) };
  }, []);

  const [dateRange, setDateRange] = useState(initialDateRange);
  const [filters, setFilters] = useState({
    userId: "all",
    status: "all",
  });
  const [selectedRegister, setSelectedRegister] = useState(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [closeRegisterData, setCloseRegisterData] = useState(null);
  const [closeDialogOpen, setCloseDialogOpen] = useState(false);
  const [closeLoading, setCloseLoading] = useState(false);
  const [exchangeRate, setExchangeRate] = useState(null);
  const [usdtRate, setUsdtRate] = useState(null);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    const from = (page - 1) * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;

    let query = supabase
      .from("cash_registers")
      .select("*", { count: "exact" })
      .order("register_date", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);

    if (dateRange?.from)
      query = query.gte("register_date", format(dateRange.from, "yyyy-MM-dd"));
    if (dateRange?.to)
      query = query.lte("register_date", format(dateRange.to, "yyyy-MM-dd"));
    if (filters.userId !== "all") query = query.eq("user_id", filters.userId);
    if (filters.status !== "all") query = query.eq("status", filters.status);

    const { data, error, count } = await query;
    if (error) {
      toast.error("No se pudo cargar el historial de cajas", {
        description: error.message,
      });
      setLoading(false);
      return;
    }

    const userIds = [
      ...new Set(
        (data || []).map((register) => register.user_id).filter(Boolean),
      ),
    ];
    const { data: registerUsers } = userIds.length
      ? await supabase
          .from("users")
          .select("id_auth, name, last_name, email")
          .in("id_auth", userIds)
      : { data: [] };
    const usersById = Object.fromEntries(
      (registerUsers || []).map((user) => [user.id_auth, user]),
    );

    setHistory(
      (data || []).map((register) => ({
        ...register,
        users: usersById[register.user_id] || null,
      })),
    );
    setTotalCount(count || 0);
    setLoading(false);
  }, [dateRange, filters, page]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const updateFilter = (key, value) => {
    setPage(1);
    setFilters((current) => ({ ...current, [key]: value }));
  };

  const openCloseRegister = async (register) => {
    setCloseLoading(true);

    const [
      movementsResponse,
      accountMovementsResponse,
      blueRateResponse,
      usdtRateResponse,
      cashAccountsResponse,
    ] = await Promise.all([
      fetchAllSupabaseRows((from, to) =>
        supabase
          .from("cash_register_movements")
          .select(
            "*, accounts!cash_register_movements_account_id_fkey(name, currency, is_efectivo, is_caja_virtual)",
          )
          .eq("cash_register_id", register.id)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to),
      ).then((data) => ({ data, error: null })).catch((error) => ({ data: null, error })),
      fetchAllSupabaseRows((from, to) =>
        supabase
          .from("account_movements")
          .select("*, accounts(name, currency)")
          .in("related_table", [
            "cash_register",
            "cash_register_opening_adjustment",
          ])
          .eq("related_id", register.id)
          .order("id", { ascending: true })
          .range(from, to),
      ).then((data) => ({ data, error: null })).catch((error) => ({ data: null, error })),
      supabase
        .from("fx_rates")
        .select("rate")
        .eq("source", "blue")
        .eq("is_active", true)
        .maybeSingle(),
      supabase.from("accounts").select("id").eq("is_efectivo", true),
      supabase
        .from("fx_rates")
        .select("rate")
        .eq("source", "USDT")
        .eq("is_active", true)
        .maybeSingle(),
    ]);

    const error =
      movementsResponse.error ||
      accountMovementsResponse.error ||
      blueRateResponse.error ||
      usdtRateResponse.error ||
      cashAccountsResponse.error;

    if (error) {
      toast.error("No se pudo cargar la caja para cerrar", {
        description: error.message,
      });
      setCloseLoading(false);
      return;
    }

    setExchangeRate(Number(blueRateResponse.data?.rate || 0) || null);
    setUsdtRate(Number(usdtRateResponse.data?.rate || 0) || null);
    setCloseRegisterData({
      register,
      movements: movementsResponse.data || [],
      accountMovements: accountMovementsResponse.data || [],
      efectivoAccounts: cashAccountsResponse.data || [],
    });
    setCloseLoading(false);
    setCloseDialogOpen(true);
  };

  const closeHistoricalRegister = async (amounts, notes) => {
    if (!closeRegisterData?.register) {
      return { ok: false, error: "No hay caja seleccionada" };
    }

    setCloseLoading(true);
    try {
      const { error } = await supabase.rpc("close_cash_register_atomic", {
        p_register_id: closeRegisterData.register.id,
        p_closed_amounts: amounts,
        p_notes: notes,
      });

      if (error) throw error;

      const { data: updatedRegister, error: updatedError } = await supabase
        .from("cash_registers")
        .select("*")
        .eq("id", closeRegisterData.register.id)
        .single();

      if (updatedError) throw updatedError;

      const { data: closedMovements, error: movementsError } = await supabase
        .from("cash_register_movements")
        .select(
          "*, accounts!cash_register_movements_account_id_fkey(name, currency, is_efectivo, is_caja_virtual)",
        )
        .eq("cash_register_id", closeRegisterData.register.id)
        .order("created_at", { ascending: true });

      if (movementsError) throw movementsError;

      await loadHistory();
      return {
        ok: true,
        register: {
          ...updatedRegister,
          users: closeRegisterData.register.users,
        },
        movements: closedMovements || [],
      };
    } catch (error) {
      console.error("Error cerrando caja desde historial:", error);
      return { ok: false, error: error.message };
    } finally {
      setCloseLoading(false);
    }
  };

  const getDefaultWeekRange = () => {
    const start = new Date();
    start.setDate(start.getDate() - start.getDay() + 1);
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    return { from: start, to: end };
  };

  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  return (
    <div className="@container/main flex flex-1 flex-col gap-4 py-6">
      <div className="flex flex-col gap-3 sm:flex-row lg:items-center sm:justify-between">
        <div className="flex gap-3">
          <div className="flex-1">
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  className="flex items-center gap-2 w-full min-w-[220px]"
                >
                  <IconCalendar className="h-4 w-4" />
                  {dateRange?.from && dateRange?.to
                    ? `${dateRange.from.toLocaleDateString("es-AR")} - ${dateRange.to.toLocaleDateString("es-AR")}`
                    : "Filtrar por fecha"}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="p-3" align="start">
                <Calendar
                  mode="range"
                  selected={dateRange}
                  onSelect={setDateRange}
                  locale={es}
                  initialFocus
                />
              </PopoverContent>
            </Popover>
          </div>
          {/* Filtro por estado */}
          {/* Semana actual */}
          <div className="hidden sm:flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() => setDateRange(getDefaultWeekRange())}
              className="whitespace-nowrap"
            >
              Semana actual
            </Button>
            <Select
              value={filters.status}
              onValueChange={(value) => updateFilter("status", value)}
            >
              <SelectTrigger>
                <SelectValue placeholder="Todos los estados" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="open">Abiertas</SelectItem>
                <SelectItem value="closed">Cerradas</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="flex w-full justify-end gap-3 lg:w-auto lg:justify-end">
          <div className="sm:hidden">
            <Select
              value={filters.status}
              onValueChange={(value) => updateFilter("status", value)}
            >
              <SelectTrigger>
                <SelectValue placeholder="Todos los estados" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="open">Abiertas</SelectItem>
                <SelectItem value="closed">Cerradas</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Button variant="outline" onClick={loadHistory} disabled={loading}>
            <IconRefresh className="h-4 w-4" />
            Actualizar
          </Button>
        </div>
      </div>

      <CashRegisterHistory
        history={history}
        loading={loading}
        onViewDetail={(register) => {
          setSelectedRegister(register);
          setDetailOpen(true);
        }}
        onCloseRegister={openCloseRegister}
      />

      <div className="flex items-center justify-between text-sm text-muted-foreground">
        <span>{totalCount} cajas encontradas</span>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1 || loading}
            onClick={() => setPage((current) => current - 1)}
          >
            Anterior
          </Button>
          <span>
            {page} / {totalPages}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={page >= totalPages || loading}
            onClick={() => setPage((current) => current + 1)}
          >
            Siguiente
          </Button>
        </div>
      </div>

      <CashRegisterDetail
        register={selectedRegister}
        open={detailOpen}
        onOpenChange={setDetailOpen}
      />

      {closeRegisterData && (
        <DialogCloseCashRegister
          open={closeDialogOpen}
          onOpenChange={setCloseDialogOpen}
          register={closeRegisterData.register}
          movements={closeRegisterData.movements}
          onConfirm={closeHistoricalRegister}
          loading={closeLoading}
          exchangeRate={exchangeRate}
          usdtRate={usdtRate}
          accountMovements={closeRegisterData.accountMovements}
          efectivoAccounts={closeRegisterData.efectivoAccounts}
        />
      )}
    </div>
  );
}
