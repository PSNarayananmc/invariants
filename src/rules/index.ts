import type { Rule } from "../types.js";
import { currencyRule } from "./currency.js";
import { tenantScopeRule } from "./tenant-scope.js";
import { timeUnitsRule } from "./time-units.js";
import { timezoneRule } from "./timezone.js";

export const ALL_RULES: readonly Rule[] = [
  currencyRule,
  timeUnitsRule,
  timezoneRule,
  tenantScopeRule,
] as const;

export { currencyRule, timeUnitsRule, timezoneRule, tenantScopeRule };
