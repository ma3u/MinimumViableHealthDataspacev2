/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

"use client";

/**
 * The variable filter of the catalogue and /data/discover (HealthDCAT-AP
 * Release 9 hasVariables, #1480 step 3), in words a researcher reads: kinds
 * of data grouped by area, not `measurement.value_as_number`. The columns
 * behind a choice show underneath, for whoever wants them.
 */
import { useT } from "@/lib/i18n/translate";
import { VARIABLE_GROUPS, type VariableChoice } from "@/lib/catalog-variables";

interface Props {
  id: string;
  choices: VariableChoice[];
  value: string;
  onChange: (value: string) => void;
  labelClassName: string;
  selectClassName: string;
}

export default function VariableFilter({
  id,
  choices,
  value,
  onChange,
  labelClassName,
  selectClassName,
}: Props) {
  const t = useT("catalog");
  const label = (c: VariableChoice) => (c.translatable ? t(c.label) : c.label);
  const chosen = choices.find((c) => c.value === value);
  // A value from an older link (`?variable=measurement`) is not a choice;
  // it stays selectable so the filter shows what is applied.
  const extra = value && !chosen ? value : "";
  const kinds = choices.filter((c) => c.translatable).length;

  return (
    <>
      <label htmlFor={id} className={labelClassName}>
        {t("Contained data")}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        data-testid="variable-filter"
        className={selectClassName}
      >
        <option value="">{t("Any kind of data")}</option>
        {extra && <option value={extra}>{extra}</option>}
        {VARIABLE_GROUPS.map((g) => {
          const inGroup = choices.filter((c) => c.group === g.id);
          if (inGroup.length === 0) return null;
          return (
            <optgroup key={g.id} label={t(g.label)}>
              {inGroup.map((c) => (
                <option key={c.value} value={c.value}>
                  {label(c)}
                </option>
              ))}
            </optgroup>
          );
        })}
      </select>
      <p
        className="mt-2 text-[10px] text-(--text-secondary)"
        data-testid="variable-filter-help"
      >
        {chosen
          ? t("In the data as: {columns}", {
              columns: chosen.columns.join(", "),
            })
          : t(
              "Shows only datasets that contain this kind of data. {n} kinds in the catalogue.",
              { n: kinds },
            )}
      </p>
    </>
  );
}
