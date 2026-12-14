export const theme = `
  :root {
    color-scheme: light;
    font-family: system-ui, sans-serif;
    --ink: #252122;
    --muted: #66595d;
    --canvas: #f6f3f1;
    --surface: #fff;
    --line: #ded6d7;
    --line-soft: #ece6e7;
    --accent: #8f2037;
    --accent-dark: #68182b;
    --accent-wash: #f4e8eb;
    --radius: .85rem;
    --shadow: 0 12px 30px #491a2510;
    color: var(--ink);
    background: var(--canvas);
  }
  * { box-sizing: border-box }
  :focus-visible { outline: 3px solid var(--accent); outline-offset: 3px }
  :is(input, select, button) { font: inherit }
  :is(input, select) { background: var(--surface); color: var(--ink); border: 1px solid var(--line); border-radius: .45rem }
  button { cursor: pointer; border: 1px solid transparent; border-radius: .45rem; background: var(--accent); color: var(--surface) }
  button:hover { background: var(--accent-dark) }
`
