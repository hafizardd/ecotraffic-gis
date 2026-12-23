"use client";
import { useId, useState } from "react";
import { Trash2 } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { deleteEmissionHistory } from "@/services/api";
import { formatLocalizedNumber } from "@/i18n/format";
import type { AnalyticsQuery } from "@/types";

type Scope = "beyond" | "page";

export default function EmissionBulkDelete({
  query,
  page,
  pageSize = 8,
  totalPages,
  sort,
  order,
  onDeleted,
  disabled = false,
}: {
  query: AnalyticsQuery;
  page: number;
  pageSize?: number;
  totalPages: number;
  sort: string;
  order: "asc" | "desc";
  onDeleted: () => void;
  disabled?: boolean;
}) {
  const { t, lang } = useLanguage();
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<Scope>("beyond");
  const [targetText, setTargetText] = useState(String(page));
  const [lastPage, setLastPage] = useState(page);
  const [matched, setMatched] = useState<number | null>(null);
  const [result, setResult] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (page !== lastPage) {
    setLastPage(page);
    setTargetText(String(page));
    setMatched(null);
  }

  function clamp(value: number): number {
    const candidate =
      Number.isFinite(value) && value >= 1 ? Math.floor(value) : 1;
    return scope === "page" ? Math.min(candidate, totalPages) : candidate;
  }
  function commitTarget(): number {
    const target = clamp(parseInt(targetText, 10));
    setTargetText(String(target));
    return target;
  }
  function step(delta: number) {
    setTargetText(String(clamp((parseInt(targetText, 10) || 1) + delta)));
    setMatched(null);
    setResult(null);
  }
  function toggle() {
    setOpen((value) => !value);
    setError(null);
  }
  async function preview() {
    const target = commitTarget();
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setMatched(
        (
          await deleteEmissionHistory(query, {
            page: target,
            page_size: pageSize,
            sort,
            order,
            scope,
            dry_run: true,
          })
        ).matched ?? 0,
      );
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("delete.previewError"),
      );
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    const target = commitTarget();
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const count =
        matched ??
        (
          await deleteEmissionHistory(query, {
            page: target,
            page_size: pageSize,
            sort,
            order,
            scope,
            dry_run: true,
          })
        ).matched ??
        0;
      setMatched(count);
      if (!count) return;
      if (
        !window.confirm(
          t("delete.confirm", { n: formatLocalizedNumber(count, lang, 0) }),
        )
      )
        return;
      const response = await deleteEmissionHistory(query, {
        page: target,
        page_size: pageSize,
        sort,
        order,
        scope,
        dry_run: false,
      });
      setResult(response.deleted ?? 0);
      setMatched(null);
      onDeleted();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("delete.deleteError"),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="btn btn-danger"
        aria-expanded={open}
        aria-controls={panelId}
        disabled={disabled || busy}
        onClick={toggle}
      >
        <Trash2 size={15} aria-hidden="true" />
        {t("delete.trigger")}
      </button>
      {open && (
        <div
          className="delete-panel"
          id={panelId}
          role="region"
          aria-label={t("delete.panelAria")}
        >
          <label>
            {t("delete.scope")}
            <select
              value={scope}
              disabled={busy}
              onChange={(event) => {
                setScope(event.target.value as Scope);
                setMatched(null);
                setResult(null);
              }}
            >
              <option value="beyond">{t("delete.scope.beyond")}</option>
              <option value="page">{t("delete.scope.page")}</option>
            </select>
          </label>
          <div className="delete-field">
            <span>{t("delete.page")}</span>
            <div className="delete-stepper">
              <button
                type="button"
                className="page-btn"
                disabled={busy}
                aria-label={t("delete.prevPage")}
                onClick={() => step(-1)}
              >
                −
              </button>
              <input
                type="number"
                min={1}
                max={scope === "page" ? totalPages : undefined}
                value={targetText}
                disabled={busy}
                aria-label={t("delete.pageAria")}
                onChange={(event) => {
                  setTargetText(event.target.value);
                  setMatched(null);
                  setResult(null);
                }}
                onBlur={() => commitTarget()}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    commitTarget();
                  }
                }}
              />
              <button
                type="button"
                className="page-btn"
                disabled={busy}
                aria-label={t("delete.nextPage")}
                onClick={() => step(1)}
              >
                +
              </button>
              <small>
                {t("delete.of", {
                  total: formatLocalizedNumber(totalPages, lang, 0),
                })}
              </small>
            </div>
          </div>
          <div className="delete-actions">
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void preview()}
            >
              {t("delete.preview")}
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy}
              onClick={() => void remove()}
            >
              {t("delete.action")}
            </button>
          </div>
          <p className="delete-note">{t("delete.note")}</p>
          {matched !== null && (
            <small role="status">
              {t("delete.matched", {
                n: formatLocalizedNumber(matched, lang, 0),
              })}
            </small>
          )}
          {result !== null && (
            <small role="status">
              {t("delete.deleted", {
                n: formatLocalizedNumber(result, lang, 0),
              })}
            </small>
          )}
          {error && (
            <span role="alert" className="toolbar-error">
              {error}
            </span>
          )}
        </div>
      )}
    </>
  );
}
