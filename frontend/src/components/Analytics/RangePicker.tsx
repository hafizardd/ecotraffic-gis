"use client";

import { useState } from "react";
import { CalendarIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Field, FieldLabel } from "@/components/ui/field";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { TimeInput } from "@/components/ui/time-input";
import { useLanguage } from "@/context/LanguageContext";
import { formatWindowRangeWib, localeFor } from "@/i18n/format";
import { fromWibParts, toWibParts, WIB_TIME_ZONE } from "@/utils/wib";

const MAX_RANGE_MS = 31 * 86400000;

export interface DateRange {
  from: string;
  to: string;
}

export default function RangePicker({
  value,
  onApply,
}: {
  value: DateRange | null;
  onApply: (range: DateRange) => void;
}) {
  const { t, lang } = useLanguage();
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState<[string, string] | null>(null);
  const [startTime, setStartTime] = useState<string | null>("00:00");
  const [endTime, setEndTime] = useState<string | null>("23:59");
  const [today, setToday] = useState<string | undefined>(undefined);
  const [invalid, setInvalid] = useState(false);

  function changeOpen(next: boolean) {
    if (next) {
      const start = value && toWibParts(value.from);
      const end = value && toWibParts(value.to);
      setDays(start && end ? [start.date, end.date] : null);
      setStartTime(start?.time ?? "00:00");
      setEndTime(end?.time ?? "23:59");
      setToday(toWibParts(new Date().toISOString()).date);
      setInvalid(false);
    }
    setOpen(next);
  }

  function apply() {
    if (!days || !startTime || !endTime) {
      return setInvalid(true);
    }
    const from = fromWibParts(days[0], startTime);
    const to = fromWibParts(days[1], endTime);
    const span = Date.parse(to) - Date.parse(from);
    if (span <= 0 || span > MAX_RANGE_MS) {
      return setInvalid(true);
    }
    setOpen(false);
    onApply({ from, to });
  }

  const times = [
    { label: t("range.from"), value: startTime, onChange: setStartTime },
    { label: t("range.to"), value: endTime, onChange: setEndTime },
  ];

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger
        render={<Button variant={value ? "secondary" : "outline"} />}
      >
        <CalendarIcon aria-hidden="true" />
        <span className={value ? "tabular-nums" : undefined}>
          {value
            ? formatWindowRangeWib(value.from, value.to, lang)
            : t("range.custom")}
        </span>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        // The selected day, or today: the arrow keys work straight away.
        initialFocus="[data-slot=calendar-day][tabindex='0']"
        aria-label={t("range.custom")}
        className="w-80"
      >
        <Calendar
          mode="range"
          value={days}
          onValueChange={(next) => {
            setInvalid(false);
            setDays(
              Array.isArray(next) && next.length === 2
                ? [next[0], next[1]]
                : null,
            );
          }}
          locale={localeFor(lang)}
          timeZone={WIB_TIME_ZONE}
          max={today}
          fixedWeeks
          previousLabel={t("range.prevMonth")}
          nextLabel={t("range.nextMonth")}
        />
        <div className="grid grid-cols-2 gap-3 border-t pt-4">
          {times.map((field) => (
            <Field key={field.label}>
              <FieldLabel>{field.label}</FieldLabel>
              <TimeInput
                value={field.value}
                onValueChange={(next) => {
                  setInvalid(false);
                  field.onChange(next);
                }}
                hourCycle={24}
                locale={localeFor(lang)}
              />
            </Field>
          ))}
        </div>
        {invalid ? (
          <p role="alert" className="text-destructive">
            {t("range.error")}
          </p>
        ) : null}
        <Button onClick={apply}>{t("range.apply")}</Button>
      </PopoverContent>
    </Popover>
  );
}
