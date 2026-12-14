export function applyTheme(theme: string | null) {
  if (theme !== 'light' && theme !== 'dark') return
  document.documentElement.style.colorScheme = theme
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    meta.content = theme === 'dark' ? '#171b1e' : '#ffffff'
  }
}
