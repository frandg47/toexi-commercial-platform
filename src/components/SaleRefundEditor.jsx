import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const paymentCurrency = (payment) => {
  const method = `${payment?.method || ""}`.trim().toUpperCase();
  if (method === "USDT") return "USDT";
  if (Number(payment?.amount_usd || 0) > 0) return "USD";
  return "ARS";
};

const paymentAmount = (payment, currency) =>
  Number(currency === "ARS" ? payment?.amount_ars : payment?.amount_usd) || 0;

const accountsFor = (accounts, currency, source) =>
  (accounts || []).filter(
    (account) =>
      account.active === true &&
      account.currency === currency &&
      (source !== "cash" || account.is_efectivo) &&
      (source !== "account" ||
        (!account.is_reference_capital && !account.is_efectivo)),
  );

const buildEntry = (payment, accounts) => {
  const currency = paymentCurrency(payment);
  const originalAccount = (accounts || []).find(
    (account) => String(account.id) === String(payment.account_id),
  );

  return {
    sale_payment_id: payment.id,
    currency,
    original_amount: paymentAmount(payment, currency),
    amount: paymentAmount(payment, currency),
    source: "",
    account_id: originalAccount?.id || null,
    method: payment.method || "Medio de pago",
  };
};

const toRefundLines = (entries) =>
  entries
    .filter((entry) => entry.source && entry.source !== "none")
    .map((entry) => ({
      sale_payment_id: entry.sale_payment_id,
      amount: Number(entry.amount) || 0,
      currency: entry.currency,
      source: entry.source,
      account_id: entry.account_id ? Number(entry.account_id) : null,
    }));

const formatAmount = (amount, currency) =>
  new Intl.NumberFormat("es-AR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount || 0) + ` ${currency}`;

export default function SaleRefundEditor({
  payments = [],
  accounts = [],
  currentRegister = null,
  onChange,
  onValidityChange,
}) {
  const [entries, setEntries] = useState(() =>
    payments.map((payment) => buildEntry(payment, accounts)),
  );
  const [noPaymentRefundConfirmed, setNoPaymentRefundConfirmed] = useState(false);

  useEffect(() => {
    setEntries(
      payments.map((payment) => buildEntry(payment, accounts)),
    );
    setNoPaymentRefundConfirmed(false);
  }, [payments, accounts]);

  useEffect(() => {
    onChange?.(toRefundLines(entries));
  }, [entries, onChange]);

  useEffect(() => {
    const complete = payments.length
      ? entries.length === payments.length &&
        entries.every((entry) => {
          if (entry.source === "none") return true;
          const amount = Number(entry.amount);
          return (
            ["cash", "account"].includes(entry.source) &&
            Number.isFinite(amount) &&
            amount > 0 &&
            amount <= entry.original_amount &&
            !!entry.account_id &&
            (entry.source !== "cash" || !!currentRegister?.id)
          );
        })
      : noPaymentRefundConfirmed;
    onValidityChange?.(complete);
  }, [
    entries,
    payments.length,
    noPaymentRefundConfirmed,
    currentRegister?.id,
    onValidityChange,
  ]);

  const updateEntry = (paymentId, patch) => {
    setEntries((current) =>
      current.map((entry) =>
        String(entry.sale_payment_id) === String(paymentId)
          ? { ...entry, ...patch }
          : entry,
      ),
    );
  };

  if (!payments.length) {
    return (
      <div className="space-y-2 rounded-md border p-3 text-sm">
        <p className="font-medium">Reintegro del dinero</p>
        <p className="text-muted-foreground">
          Esta venta no tiene pagos detallados asociados. No se puede registrar
          un reintegro automático desde este formulario. Si se devolvió dinero,
          registrá el movimiento correspondiente antes de anular.
        </p>
        <label className="flex items-center gap-2">
          <Checkbox
            checked={noPaymentRefundConfirmed}
            onCheckedChange={(checked) =>
              setNoPaymentRefundConfirmed(checked === true)
            }
          />
          Confirmo que no hubo reintegro de dinero.
        </label>
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-md border p-3">
      <div>
        <p className="text-sm font-medium">¿Cómo se devolvió el dinero?</p>
        <p className="text-xs text-muted-foreground">
          Elegí expresamente cómo se devolvió cada pago. El efectivo se descuenta
          de la caja abierta de hoy y una cuenta se ajusta sin modificar la caja.
        </p>
      </div>

      <div className="max-h-64 space-y-3 overflow-y-auto pr-1">
        {entries.map((entry) => {
          const availableAccounts = accountsFor(
            accounts,
            entry.currency,
            entry.source,
          );
          const selectedAccountId = availableAccounts.some(
            (account) => String(account.id) === String(entry.account_id),
          )
            ? String(entry.account_id)
            : "";

          return (
            <div
              key={entry.sale_payment_id}
              className="space-y-2 rounded-md bg-muted/40 p-3"
            >
              <div className="flex items-start justify-between gap-2 text-sm">
                <span className="font-medium">{entry.method}</span>
                <span className="text-right text-muted-foreground">
                  Cobrado: {formatAmount(entry.original_amount, entry.currency)}
                </span>
              </div>

              <div className="space-y-1">
                <Label>Destino del reintegro</Label>
                <Select
                  value={entry.source}
                  onValueChange={(source) => {
                    const nextAccounts = accountsFor(
                      accounts,
                      entry.currency,
                      source,
                    );
                    const preferredAccount = nextAccounts.find(
                      (account) =>
                        String(account.id) === String(entry.account_id),
                    );
                    updateEntry(entry.sale_payment_id, {
                      source,
                      account_id:
                        source === "none"
                          ? null
                          : preferredAccount?.id || nextAccounts[0]?.id || null,
                      amount:
                        source === "none" ? 0 : entry.original_amount,
                    });
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Elegí cómo se reintegró" />
                  </SelectTrigger>
                  <SelectContent>
                    {currentRegister && (
                      <SelectItem value="cash">
                        Efectivo — caja del {currentRegister.register_date}
                      </SelectItem>
                    )}
                    <SelectItem value="account">Cuenta</SelectItem>
                    <SelectItem value="none">No hubo reintegro</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {entry.source && entry.source !== "none" && (
                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label>Cuenta de origen</Label>
                    <Select
                      value={selectedAccountId}
                      onValueChange={(value) =>
                        updateEntry(entry.sale_payment_id, {
                          account_id: Number(value),
                        })
                      }
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Elegí una cuenta" />
                      </SelectTrigger>
                      <SelectContent>
                        {availableAccounts.map((account) => (
                          <SelectItem key={account.id} value={String(account.id)}>
                            {account.name} · {account.currency}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {!availableAccounts.length && (
                      <p className="text-xs text-destructive">
                        No hay cuentas disponibles en {entry.currency} para este
                        tipo de reintegro.
                      </p>
                    )}
                  </div>

                  <div className="space-y-1">
                    <Label>Monto efectivamente devuelto ({entry.currency})</Label>
                    <Input
                      type="number"
                      min="0"
                      max={entry.original_amount}
                      step="0.01"
                      value={entry.amount}
                      onChange={(event) =>
                        updateEntry(entry.sale_payment_id, {
                          amount: event.target.value,
                        })
                      }
                    />
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {!currentRegister && (
        <p className="text-xs text-amber-700">
          No hay una caja abierta hoy. Podés registrar reintegros desde una
          cuenta, pero no elegir efectivo de caja.
        </p>
      )}
    </div>
  );
}
