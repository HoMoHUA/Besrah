// Inputs have been folded by the food or Ask normalizer. Both turn a ZWNJ into a space.
// Scope this rule to a plain dish search. Never remove an item from the underlying menu.
const PIZZA_PRODUCT = /(?:^| )(خمیر|پنیر|سس|پودر|نان|[آا]رد|ادویه|چاشنی|سمبوسه|سنبوسه|پیراشکی|اشترودل) *پیتزا/;
export function pizzaProduct(text: string): string | undefined {
  const match = PIZZA_PRODUCT.exec(text);
  return match && !text.slice(0, match.index).includes('پیتزا') ? match[1] + ' پیتزا' : undefined;
}
export function isPizzaDish(name: string): boolean {
  const at = name.indexOf('پیتزا');
  if (at < 0 || name.includes('پیتزایی')) return false;
  const before = name.slice(0, at);
  // Ingredient blends such as «ادویه پاستا و پیتزا» need not be adjacent.
  // Restrict exclusions to the prefix so «پیتزا چهار پنیر» and «پیتزا با خمیر نازک» survive.
  return !pizzaProduct(name) && !/(?:^| )(?:ارد|ادویه|چاشنی|سمبوسه|سنبوسه|اشترودل|پیراشکی|نودالیت|چیپس|اسنک)(?: |$)/.test(before)
    && !/(?:طعم|مزه|وپنیر) *$/.test(before);
}
