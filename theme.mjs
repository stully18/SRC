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
  @media screen and (hover: hover) and (prefers-reduced-motion: no-preference) {
    :is(button, .board-actions a, .week-nav a) {
      transition: transform 140ms ease, box-shadow 140ms ease, background-color 140ms ease;
    }
    :is(button, .board-actions a, .week-nav a):hover { transform: translateY(-2px); box-shadow: var(--shadow) }
    :is(button, .board-actions a, .week-nav a):active { transform: translateY(0) }
    :is(.shift-grid section, .report, .week-scroll) {
      transition: border-color 160ms ease, box-shadow 160ms ease;
    }
    :is(.shift-grid section, .report, .week-scroll):hover { border-color: #c3a3ac; box-shadow: 0 10px 24px #491a2520 }
  }
`
