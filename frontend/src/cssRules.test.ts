/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const index = readFileSync('src/index.css', 'utf8')
const landing = readFileSync('src/pages/landing.css', 'utf8')

describe('landing display face (N2)', () => {
  it('defines --font-display with Archivo and the page loads Archivo', () => {
    expect(index).toMatch(/--font-display:\s*'Archivo'/)
    expect(readFileSync('index.html', 'utf8')).toContain('family=Archivo')
  })
})

describe('page transitions (N3)', () => {
  it('cross-fades the root over 180 ms with an 8 px rise on the new page', () => {
    expect(index).toMatch(/::view-transition-old\(root\)\s*\{[^}]*180ms/)
    expect(index).toMatch(/::view-transition-new\(root\)\s*\{[^}]*180ms/)
    expect(index).toMatch(/@keyframes vtIn\s*\{[^}]*translateY\(8px\)/)
  })

  it('turns every view-transition animation off under reduced motion', () => {
    expect(index).toMatch(/prefers-reduced-motion: reduce\)\s*\{[^}]*::view-transition-group\(\*\)[^}]*animation:\s*none/)
  })
})

describe('the hero load animation (N5)', () => {
  it('is scoped to the landing page, so the account pages do not play it', () => {
    const rules = landing.split(/\r?\n/).filter(line => line.includes('html.motion-ok') && /\.(h1-line|hero-lead)/.test(line))
    expect(rules.length).toBeGreaterThan(0)
    for (const rule of rules) expect(rule.match(/html\.motion-ok\s+\S+/g)!.every(part => /\.poster/.test(rule.slice(rule.indexOf(part)).split('{')[0]))).toBe(true)
  })
})

describe('the sticky landing header', () => {
  it('sticks to the top with a 75% tint, no blur, and a border only when scrolled', () => {
    expect(landing).toMatch(/\.poster-nav \{[^}]*position: sticky;[^}]*top: 0;[^}]*color-mix\(in srgb, var\(--background\) 75%, transparent\)/)
    expect(landing).toMatch(/\.poster-nav\[data-scrolled='true'\] \{\s*border-bottom-color: var\(--border\);\s*\}/)
    expect(landing).not.toMatch(/backdrop-filter/)
  })

  it('goes opaque under reduced transparency and drops the fade under reduced motion', () => {
    expect(landing).toMatch(/@media \(prefers-reduced-transparency: reduce\) \{\s*\.docbot-site \.poster-nav \{\s*background-color: var\(--background\);/)
    expect(landing).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.docbot-site \.poster-nav \{\s*transition: none;/)
  })
})

describe('the landing header links and tiles', () => {
  it('brightens the header links on hover with no pill, as on t3.codes', () => {
    expect(landing).toMatch(/\.poster-nav-link \{[^}]*color: #c4c4ca;[^}]*transition: color 180ms;/)
    expect(landing).toMatch(/\.poster-nav-link:hover,\s*\.poster-nav-link:focus-visible \{\s*color: var\(--foreground\);\s*\}/)
    expect(landing).not.toMatch(/\.poster-nav-link[^{]*\{[^}]*background/)
  })

  it('shifts each tile by the cursor times its depth, and not under reduced motion', () => {
    expect(landing).toMatch(/\.float-mark \{[^}]*translate: calc\(var\(--px\) \* var\(--depth, 1\)\) calc\(var\(--py\) \* var\(--depth, 1\)\);[^}]*transition: translate 700ms/)
    expect(landing).toMatch(/prefers-reduced-motion: reduce\) \{[^@]*\.float-mark \{\s*translate: none;\s*transition: none;/)
  })

  it('keeps only the large tiles up to 1100 px and none below 900 px', () => {
    expect(landing).toMatch(/@media \(max-width: 1100px\) \{\s*\.float-mark-docbot,\s*\.float-mark-shopping,\s*\.float-mark-file,\s*\.float-mark-warranty \{\s*display: none;/)
    expect(landing).toMatch(/@media \(max-width: 899px\) \{\s*\.floating-tiles \{\s*display: none;/)
  })

  it('plays the t3-style load-in only under html.motion-ok, with staggered delays', () => {
    for (const [selector, delay] of [['.h1-line', 'var(--d, 0ms)'], ['.hero-lead', '300ms'], ['.hero-links', '400ms'], ['.product-picture', '520ms']])
      expect(landing).toContain(`html.motion-ok .poster ${selector} { animation: landingRise 700ms cubic-bezier(0.2, 0.7, 0.2, 1) ${delay} both; }`)
    expect(landing).toMatch(/html\.motion-ok \.poster \.float-tile \{ animation: tileIn 1s/)
    expect(landing).toMatch(/@keyframes tileIn \{\s*from \{\s*opacity: 0;\s*transform: translate\(var\(--fx\), var\(--fy\)\) rotate\(calc\(var\(--rot\) \+ 24deg\)\) scale\(0\.6\);/)
  })

  it('sets the landing page in the t3.codes font stack at weight 600', () => {
    expect(landing).toContain("font-family: -apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI', system-ui, sans-serif;")
    expect(landing).not.toContain('font-weight: 800;')
    expect(readFileSync('index.html', 'utf8')).toContain('family=Inter:wght@100..900')
  })
})

describe('motion tokens and the phone layout (plan PR 7, Revisions 2 and 3)', () => {
  const phone = readFileSync('src/components/phone/phone.css', 'utf8')

  it('defines the easing and duration tokens, with a linear() spring behind @supports', () => {
    expect(index).toMatch(/--ease-out-soft:\s*cubic-bezier\(\.2, 0, 0, 1\)/)
    expect(index).toMatch(/--ease-spring:\s*cubic-bezier\(\.32, \.72, 0, 1\)/)
    expect(index).toMatch(/@supports \(transition-timing-function: linear\(0, 1\)\)\s*\{[^}]*--ease-spring:\s*linear\(/)
    expect(index).toMatch(/--dur-fast:\s*120ms;[\s\S]*--dur-base:\s*200ms;[\s\S]*--dur-slow:\s*340ms;/)
  })

  it("uses the app's own tokens: no iOS colours, no system font stack, no blurred bars", () => {
    expect(phone).not.toMatch(/--ios-|-apple-system|backdrop-filter|#0A84FF|#007AFF/i)
    expect(phone).not.toMatch(/font-family/)
  })

  it('presses to 0.98, springing back, and animates only transform and opacity', () => {
    expect(phone).toMatch(/\.phone \.press \{ transition: transform var\(--dur-fast\) var\(--ease-spring\); \}/)
    expect(phone).toMatch(/\.phone \.press:active \{ transform: scale\(\.98\)/)
    for (const [, props] of phone.matchAll(/transition:\s*([^;]+);/g)) {
      for (const part of props.split(',')) expect(['transform', 'opacity', 'none']).toContain(part.trim().split(/\s+/)[0])
    }
    for (const [, body] of phone.matchAll(/@keyframes [\w-]+ \{([^}]*\})\s*\}/g)) expect(body).toMatch(/^\s*(from|to) \{ (transform|opacity):/)
  })

  it('gives links an invisible 44 px area instead of growing them, at zero specificity', () => {
    expect(phone).toMatch(/:where\(\.phone a\[href\]\)::after \{[^}]*position: absolute;[^}]*calc\(\(100% - 44px\) \/ 2\)/)
    expect(phone).not.toMatch(/:is\([^)]*a\[href\][^)]*\)\s*\{ min-height/)
  })

  it('keeps both bars out of the page cross-fade', () => {
    for (const name of ['phone-tabbar', 'phone-navbar']) {
      expect(phone).toContain(`view-transition-name: ${name};`)
      expect(phone).toContain(`::view-transition-old(${name}) { display: none; }`)
    }
  })

  it('honours more contrast with stronger hairlines and a solid grabber, and needs no reduced-transparency rule', () => {
    expect(phone).toMatch(/prefers-contrast: more\)\s*\{[^}]*--border:[^}]*\}\s*\.phone \.phone-grabber \{ opacity: 1; \}/)
    expect(phone).toMatch(/Reduced transparency needs no rule/)
  })

  it('keeps sheets a readable width on wide phones and fades a list that runs on', () => {
    expect(phone).toMatch(/\.phone \.phone-sheet \{[^}]*max-width: 560px; margin-inline: auto;/)
    expect(phone).toMatch(/\.phone \.phone-sheet-body \{[^}]*padding-bottom: 28px;[^}]*-webkit-mask-image: linear-gradient\(to bottom, #000 calc\(100% - 24px\), transparent\);[^}]*mask-image/)
  })

  it("sizes a 'fit' sheet to its content, capped at the medium height", () => {
    const medium = /\.phone \.phone-sheet-medium \{ height: (calc\([^;]+\)); \}/.exec(phone)![1]
    expect(phone).toContain(`.phone .phone-sheet-fit { height: auto; max-height: ${medium}; }`)
  })

  it('takes no taps on a closing sheet, and tightens sheet groups on short screens', () => {
    expect(phone).toContain('.phone .phone-sheet[data-leaving], .phone .phone-sheet-dim[data-leaving] { pointer-events: none; }')
    expect(phone).toMatch(/@media \(max-height: 500px\) \{ \.phone \.phone-sheet \.phone-section \{ margin-bottom: 8px; \} \}/)
  })

  it('lines the top bar up with the 32 px page edges from 640 px', () => {
    expect(phone).toMatch(/@media \(min-width: 640px\) \{\s*\.phone \.phone-navbar \{ padding-left: max\(32px/)
  })

  it('turns the phone motion off under reduced motion', () => {
    expect(phone).toMatch(/prefers-reduced-motion: reduce\)\s*\{[^}]*\.press[^}]*\.phone-tab-marker[^}]*\.phone-sheet[^}]*animation: none !important; transition: none !important;/)
  })
})

describe('motion tokens and the phone layout (plan PR 7, Revision 2)', () => {
  const phone = readFileSync('src/components/phone/phone.css', 'utf8')

  it('defines the easing and duration tokens, with a linear() spring behind @supports', () => {
    expect(index).toMatch(/--ease-out-soft:\s*cubic-bezier\(\.2, 0, 0, 1\)/)
    expect(index).toMatch(/--ease-spring:\s*cubic-bezier\(\.32, \.72, 0, 1\)/)
    expect(index).toMatch(/@supports \(transition-timing-function: linear\(0, 1\)\)\s*\{[^}]*--ease-spring:\s*linear\(/)
    expect(index).toMatch(/--dur-fast:\s*120ms;[\s\S]*--dur-base:\s*200ms;[\s\S]*--dur-slow:\s*340ms;/)
  })

  it("uses the app's own tokens: no iOS colours, no system font stack, no blurred bars", () => {
    expect(phone).not.toMatch(/--ios-|-apple-system|backdrop-filter|#0A84FF|#007AFF/i)
    expect(phone).not.toMatch(/font-family/)
  })

  it('presses to 0.98 and animates only transform and opacity', () => {
    expect(phone).toMatch(/\.phone \.press:active \{ transform: scale\(\.98\)/)
    for (const [, props] of phone.matchAll(/transition:\s*([^;]+);/g)) {
      for (const part of props.split(',')) expect(['transform', 'opacity', 'none']).toContain(part.trim().split(/\s+/)[0])
    }
    for (const [, body] of phone.matchAll(/@keyframes [\w-]+ \{([^}]*\})\s*\}/g)) expect(body).toMatch(/^\s*(from|to) \{ (transform|opacity):/)
  })

  it('turns the phone motion off under reduced motion', () => {
    expect(phone).toMatch(/prefers-reduced-motion: reduce\)\s*\{[^}]*\.press[^}]*\.phone-tab-marker[^}]*\.phone-sheet[^}]*animation: none !important; transition: none !important;/)
  })
})
