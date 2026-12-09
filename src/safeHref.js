// A link a person typed (a trip's map, a form link) is followed only when it
// is a web address. React 18 still renders `javascript:` and `data:` hrefs,
// and the family pages show staff-typed links to signed-out parents, so a
// mistyped or planted link must not run script in the app's origin.
export function safeHref(url) {
  if (typeof url !== 'string') return undefined
  const u = url.trim()
  return /^(https?:\/\/|mailto:|tel:)/i.test(u) ? u : undefined
}
