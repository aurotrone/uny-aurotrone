import {
  normalizeModelPricingCatalog,
  normalizeOpenRouterModelPricing,
} from "aurotrone/plugin-sdk/model-catalog-pricing";
import { asOptionalRecord } from "aurotrone/plugin-sdk/string-coerce-runtime";

export function normalizeCerebrasModelPricing(value: unknown) {
  const pricing = asOptionalRecord(value);
  return pricing
    ? normalizeOpenRouterModelPricing({
        ...pricing,
        input_cache_read: pricing.input_cache_read ?? pricing.prompt,
      })
    : undefined;
}

export function parseCerebrasPricingCatalog(payload: unknown) {
  return normalizeModelPricingCatalog(
    asOptionalRecord(payload)?.data,
    normalizeCerebrasModelPricing,
  );
}
