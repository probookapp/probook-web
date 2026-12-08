import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownLeft, ArrowLeft, ArrowUpRight, Pencil, Plus, Trash2 } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DateInput,
  Input,
  ListCard,
  Modal,
  ModalFooter,
  RowActions,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableNumericCell,
  TableRow,
  Textarea,
  type RowAction,
} from "@/components/ui";
import { useRouter } from "@/lib/navigation";
import { treasuryApi } from "@/lib/api";
import { apiErrorCode } from "@/lib/api-adapter";
import { formatCurrency, formatDate, formatDateISO } from "@/lib/utils";
import { paymentMethodLabelKey } from "@/lib/payment-methods";
import { usePaymentMethodOptions } from "@/hooks/usePaymentMethodOptions";
import { useAuthStore } from "@/stores/useAuthStore";
import { toast } from "@/stores/useToastStore";
import type { TreasuryMovement, TreasuryMovementInput } from "@/types";

/** The last twelve months, the period the reports open on. */
const yearStart = () => {
  const date = new Date();
  date.setMonth(date.getMonth() - 12);
  return formatDateISO(date);
};

/**
 * The owner's drawings ("prélèvements") and contributions ("apports"): money
 * taken out of or put into the business that is neither an expense nor a sale.
 * Each one says how much, when, why, by which means and who recorded it; the
 * cash journal reads them, the profit figures never do.
 */
export function TreasuryMovementsPage() {
  const { t } = useTranslation(["reports", "common"]);
  const router = useRouter();
  const queryClient = useQueryClient();
  // What the owner takes out is the owner's business: the API refuses everyone else.
  const isAdmin = useAuthStore((s) => s.currentUser?.role === "admin");
  useEffect(() => {
    if (!isAdmin) router.replace("/reports");
  }, [isAdmin, router]);

  const [from, setFrom] = useState(yearStart);
  const [to, setTo] = useState(() => formatDateISO(new Date()));
  const [editing, setEditing] = useState<TreasuryMovement | "new" | null>(null);
  const [deleting, setDeleting] = useState<TreasuryMovement | null>(null);

  const { data: movements, isLoading } = useQuery({
    queryKey: ["treasury-movements", from, to],
    queryFn: () => treasuryApi.list(from, to),
    enabled: isAdmin,
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["treasury-movements"] });
    queryClient.invalidateQueries({ queryKey: ["reports"] });
  };
  const remove = useMutation({
    mutationFn: (id: string) => treasuryApi.delete(id),
    onSuccess: () => {
      invalidate();
      setDeleting(null);
      toast.success(t("reports:treasury.deleted"));
    },
    onError: (err) =>
      toast.error(apiErrorCode(err) === "FROM_TILL" ? t("reports:treasury.fromTillLocked") : t("common:messages.error")),
  });

  if (!isAdmin) return null;

  const rows = movements ?? [];
  const withdrawn = rows.filter((m) => m.direction === "OUT").reduce((s, m) => s + m.amount, 0);
  const contributed = rows.filter((m) => m.direction === "IN").reduce((s, m) => s + m.amount, 0);
  const author = (m: TreasuryMovement) => m.created_by?.display_name || m.created_by?.username || "—";
  const directionBadge = (m: TreasuryMovement) =>
    m.direction === "OUT" ? (
      <Badge variant="warning">
        <ArrowUpRight className="h-3 w-3 me-1" />
        {t("reports:treasury.withdrawal")}
      </Badge>
    ) : (
      <Badge variant="success">
        <ArrowDownLeft className="h-3 w-3 me-1" />
        {t("reports:treasury.contribution")}
      </Badge>
    );
  const signedAmount = (m: TreasuryMovement) =>
    `${m.direction === "OUT" ? "−" : "+"} ${formatCurrency(m.amount)}`;
  const actions = (m: TreasuryMovement): RowAction[] => [
    { key: "edit", label: t("common:buttons.edit"), icon: Pencil, onSelect: () => setEditing(m), primary: true },
    {
      key: "delete",
      label: t("common:buttons.delete"),
      icon: Trash2,
      onSelect: () => setDeleting(m),
      danger: true,
      // Bound to a counted till session: it stays.
      hidden: !!m.pos_cash_movement_id,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2 sm:items-center sm:gap-4">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => router.push("/reports")}
            aria-label={t("common:buttons.back")}
            className="max-sm:-ms-2 max-sm:px-2"
          >
            <ArrowLeft className="h-4 w-4 sm:me-2" />
            <span className="max-sm:hidden">{t("common:buttons.back")}</span>
          </Button>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold text-(--color-text-primary)">{t("reports:treasury.title")}</h1>
            <p className="text-sm sm:text-base text-(--color-text-secondary)">{t("reports:treasury.subtitle")}</p>
          </div>
        </div>
        <Button onClick={() => setEditing("new")} className="shrink-0">
          <Plus className="h-4 w-4 me-2" />
          {t("reports:treasury.new")}
        </Button>
      </div>

      <Card>
        <CardContent className="pt-6 space-y-4">
          <div className="flex flex-col sm:flex-row gap-4">
            <div className="sm:w-44">
              <DateInput
                id="treasury-from"
                label={t("reports:from")}
                value={from}
                onChange={(e) => setFrom(e.target.value || yearStart())}
              />
            </div>
            <div className="sm:w-44">
              <DateInput
                id="treasury-to"
                label={t("reports:to")}
                value={to}
                onChange={(e) => setTo(e.target.value || formatDateISO(new Date()))}
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-4 bg-(--color-bg-secondary) rounded-lg">
              <p className="text-sm text-(--color-text-secondary)">{t("reports:treasury.totalWithdrawn")}</p>
              <p className="text-lg sm:text-2xl font-bold">{`− ${formatCurrency(withdrawn)}`}</p>
            </div>
            <div className="p-4 bg-(--color-bg-secondary) rounded-lg">
              <p className="text-sm text-(--color-text-secondary)">{t("reports:treasury.totalContributed")}</p>
              <p className="text-lg sm:text-2xl font-bold">{`+ ${formatCurrency(contributed)}`}</p>
            </div>
            <div className="p-4 bg-(--color-bg-secondary) rounded-lg">
              <p className="text-sm text-(--color-text-secondary)">{t("reports:treasury.net")}</p>
              <p className="text-lg sm:text-2xl font-bold">{formatCurrency(contributed - withdrawn)}</p>
            </div>
          </div>
          <p className="text-sm text-(--color-text-secondary)">{t("reports:treasury.notProfit")}</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("reports:treasury.listTitle")}</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="flex items-center justify-center h-40">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600" />
            </div>
          ) : (
            <>
              <ul className="md:hidden divide-y divide-(--color-border-primary)">
                {rows.length > 0 ? (
                  rows.map((m) => (
                    <li key={m.id}>
                      <ListCard
                        onActivate={() => setEditing(m)}
                        title={m.reason}
                        meta={`${formatDate(m.date)} · ${t(`common:${paymentMethodLabelKey(m.method)}`)} · ${author(m)}`}
                        amount={signedAmount(m)}
                        actions={<RowActions actions={actions(m)} />}
                      />
                    </li>
                  ))
                ) : (
                  <li className="px-4 py-8 text-center text-(--color-text-secondary)">{t("reports:treasury.empty")}</li>
                )}
              </ul>
              <div className="hidden md:block overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("reports:treasury.date")}</TableHead>
                      <TableHead>{t("reports:treasury.type")}</TableHead>
                      <TableHead>{t("reports:treasury.reason")}</TableHead>
                      <TableHead>{t("reports:treasury.method")}</TableHead>
                      <TableHead>{t("reports:treasury.recordedBy")}</TableHead>
                      <TableHead className="text-end">{t("reports:treasury.amount")}</TableHead>
                      <TableHead className="w-px text-end">
                        <span className="sr-only">{t("common:buttons.actions")}</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.length > 0 ? (
                      rows.map((m) => (
                        <TableRow key={m.id} onActivate={() => setEditing(m)}>
                          <TableCell className="whitespace-nowrap">{formatDate(m.date)}</TableCell>
                          <TableCell>{directionBadge(m)}</TableCell>
                          <TableCell className="min-w-48 wrap-anywhere">
                            {m.reason}
                            {m.pos_cash_movement && (
                              <span className="block text-xs text-(--color-text-secondary)">
                                {t("reports:treasury.fromTill", {
                                  register: m.pos_cash_movement.session?.register?.name ?? "",
                                })}
                              </span>
                            )}
                            {m.notes && (
                              <span className="block text-xs text-(--color-text-secondary)">{m.notes}</span>
                            )}
                          </TableCell>
                          <TableCell>{t(`common:${paymentMethodLabelKey(m.method)}`)}</TableCell>
                          <TableCell>{author(m)}</TableCell>
                          <TableNumericCell className="font-medium">{signedAmount(m)}</TableNumericCell>
                          <TableCell>
                            <RowActions actions={actions(m)} />
                          </TableCell>
                        </TableRow>
                      ))
                    ) : (
                      <TableRow>
                        <TableCell colSpan={7} className="text-center text-(--color-text-secondary) py-8">
                          {t("reports:treasury.empty")}
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {editing && (
        <TreasuryMovementModal
          movement={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={invalidate}
        />
      )}

      <Modal isOpen={!!deleting} onClose={() => setDeleting(null)} title={t("reports:treasury.deleteTitle")} size="sm">
        <p className="text-(--color-text-secondary) mb-6 wrap-anywhere">{t("reports:treasury.deleteConfirm")}</p>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={() => setDeleting(null)}>
            {t("common:buttons.cancel")}
          </Button>
          <Button
            variant="danger"
            onClick={() => deleting && remove.mutate(deleting.id)}
            isLoading={remove.isPending}
          >
            {t("common:buttons.delete")}
          </Button>
        </div>
      </Modal>
    </div>
  );
}

/** Record or correct a drawing or contribution. */
function TreasuryMovementModal({
  movement,
  onClose,
  onSaved,
}: {
  movement: TreasuryMovement | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation(["reports", "common"]);
  // Taken from a till drawer: only the wording can change, the drawer's count holds the rest.
  const fromTill = !!movement?.pos_cash_movement_id;
  const [direction, setDirection] = useState<"IN" | "OUT">(movement?.direction ?? "OUT");
  const [amount, setAmount] = useState(movement ? String(movement.amount) : "");
  const [date, setDate] = useState(movement?.date.slice(0, 10) ?? formatDateISO(new Date()));
  const [method, setMethod] = useState(movement?.method ?? "especes");
  const [reason, setReason] = useState(movement?.reason ?? "");
  const [notes, setNotes] = useState(movement?.notes ?? "");
  const methodOptions = usePaymentMethodOptions({ current: movement?.method });

  const save = useMutation({
    mutationFn: (input: TreasuryMovementInput) =>
      movement ? treasuryApi.update(movement.id, input) : treasuryApi.create(input),
    onSuccess: () => {
      onSaved();
      toast.success(t("reports:treasury.saved"));
      onClose();
    },
    onError: () => toast.error(t("common:messages.error")),
  });

  const value = Number(amount);
  const valid = value > 0 && !!date && reason.trim().length > 0;
  const dirty =
    !movement
      ? amount !== "" || reason !== "" || notes !== ""
      : reason !== movement.reason || notes !== (movement.notes ?? "") || String(movement.amount) !== amount;

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={movement ? t("reports:treasury.editTitle") : t("reports:treasury.new")}
      size="md"
      isDirty={dirty}
    >
      <div className="space-y-4">
        <Select
          id="treasury-direction"
          label={t("reports:treasury.type")}
          value={direction}
          disabled={fromTill}
          onChange={(e) => setDirection(e.target.value as "IN" | "OUT")}
          options={[
            { value: "OUT", label: t("reports:treasury.withdrawalLong") },
            { value: "IN", label: t("reports:treasury.contributionLong") },
          ]}
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input
            id="treasury-amount"
            type="number"
            inputMode="decimal"
            min={0}
            step="0.01"
            label={t("reports:treasury.amount")}
            value={amount}
            disabled={fromTill}
            onChange={(e) => setAmount(e.target.value)}
          />
          <DateInput
            id="treasury-date"
            label={t("reports:treasury.date")}
            value={date}
            disabled={fromTill}
            onChange={(e) => setDate(e.target.value)}
          />
        </div>
        <Select
          id="treasury-method"
          label={t("reports:treasury.method")}
          value={method}
          disabled={fromTill}
          onChange={(e) => setMethod(e.target.value)}
          options={methodOptions}
        />
        <Input
          id="treasury-reason"
          label={`${t("reports:treasury.reason")} *`}
          placeholder={t("reports:treasury.reasonPlaceholder")}
          value={reason}
          maxLength={200}
          onChange={(e) => setReason(e.target.value)}
        />
        <Textarea
          id="treasury-notes"
          label={t("reports:treasury.notes")}
          value={notes}
          rows={2}
          maxLength={500}
          onChange={(e) => setNotes(e.target.value)}
        />
        <p className="text-sm text-(--color-text-secondary)">
          {fromTill ? t("reports:treasury.fromTillHint") : t("reports:treasury.notProfit")}
        </p>
      </div>
      <ModalFooter className="mt-6">
        <Button variant="secondary" onClick={onClose}>
          {t("common:buttons.cancel")}
        </Button>
        <Button
          disabled={!valid}
          isLoading={save.isPending}
          onClick={() =>
            save.mutate({ direction, amount: value, date, method, reason: reason.trim(), notes: notes.trim() || null })
          }
        >
          {t("common:buttons.save")}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
