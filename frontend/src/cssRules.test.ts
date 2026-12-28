/// <reference types="node" />
import { readFileSync, readdirSync } from 'node:fs'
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
    expect(phone).toMatch(/\.phone \.phone-sheet \{[^}]*max-width: 35rem; margin-inline: auto;/)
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
    expect(phone).toMatch(/@media \(min-width: 40rem\) \{\s*\.phone \.phone-navbar \{ padding-left: max\(32px/)
  })

  it('turns the phone motion off under reduced motion', () => {
    expect(phone).toMatch(/prefers-reduced-motion: reduce\)\s*\{[^}]*\.press[^}]*\.phone-tab-marker[^}]*\.phone-sheet[^}]*animation: none !important; transition: none !important;/)
  })
})

describe('the 7b motion (plan PR 7, Revision 2 table)', () => {
  // Everything from the 7b block of index.css on.
  const motion = index.slice(index.indexOf('/* 7b motion'))
  const guarded = /@media \(prefers-reduced-motion: no-preference\) \{([\s\S]*?)\n\}/.exec(motion)?.[1] ?? ''

  it('sits in its own block, every animation inside the reduced-motion guard', () => {
    expect(motion.length).toBeGreaterThan(0)
    const outside = motion.replace(guarded, '')
    expect(outside).not.toMatch(/animation:\s*[a-z]/)
    expect(outside).not.toMatch(/transition:\s*[a-z]/)
  })

  it('animates only transform and opacity, from the motion tokens', () => {
    for (const [, name, body] of motion.matchAll(/@keyframes ([\w-]+) \{([\s\S]*?\})\s*\}/g)) {
      for (const [, prop] of body.matchAll(/([a-z-]+):/g)) expect(['transform', 'opacity'], name).toContain(prop)
    }
    for (const [, timing] of guarded.matchAll(/animation: [\w-]+ ([^;]+);/g)) {
      expect(timing, timing).toMatch(/var\(--dur-(fast|base|slow)\)/)
      expect(timing, timing).toMatch(/var\(--ease-(out-soft|spring)\)/)
    }
  })

  it('fades lists up 12 px, 30 ms apart', () => {
    expect(guarded).toMatch(/\.list-enter \{ animation: list-rise var\(--dur-slow\) var\(--ease-out-soft\) backwards; animation-delay: calc\(var\(--i, 0\) \* 30ms\); \}/)
    expect(motion).toMatch(/@keyframes list-rise \{ from \{ opacity: 0; transform: translateY\(12px\); \} \}/)
  })

  it('pulses skeletons softly in opacity', () => {
    expect(guarded).toMatch(/\.skeleton \{ animation: skeleton-pulse calc\(var\(--dur-slow\) \* 4\) var\(--ease-out-soft\) infinite alternate; \}/)
    expect(motion).toMatch(/@keyframes skeleton-pulse \{ to \{ opacity: \.5; \} \}/)
  })

  it("brings DocBot's messages in, pulses its writing dots, fades its light and pops the bell badge", () => {
    expect(guarded).toMatch(/\.docbot-message-enter \{ animation: message-in var\(--dur-base\) var\(--ease-out-soft\) backwards; \}/)
    expect(guarded).toMatch(/\.docbot-dot \{ animation: skeleton-pulse var\(--dur-slow\) var\(--ease-out-soft\) infinite alternate; \}/)
    expect(guarded).toMatch(/\.vault-led-fade \{ animation: led-fade var\(--dur-base\) var\(--ease-out-soft\) backwards; \}/)
    expect(guarded).toMatch(/\.bell-badge-pop \{ animation: badge-pop var\(--dur-slow\) var\(--ease-spring\) backwards; \}/)
    expect(motion).toMatch(/@keyframes badge-pop \{ from \{ transform: scale\(\.6\); \} \}/)
  })
})

describe('phone fields (PR 7b, design review M7)', () => {
  it('sets text fields to 16 px or the browser\'s larger text below 1024 px, outside any layer, so iOS does not zoom on focus', () => {
    expect(index).toMatch(/@media not all and \(min-width: 64rem\) \{\s*input:not\(\[type='checkbox'\]\):not\(\[type='radio'\]\):not\(\.text-lg\), textarea, select \{ font-size: max\(16px, 1rem\); \}\s*\}/)
  })
  it('leaves a field that is already larger, the Profile name at text-lg, at its own size (code review round 2)', () => {
    expect(index).toContain(":not(.text-lg), textarea, select { font-size: max(16px, 1rem); }")
  })
})

describe('the focus ring fades in (plan PR 7, Revision 7)', () => {
  const block = /\/\* Focus fade[\s\S]*?\n@media \(prefers-reduced-motion: no-preference\) \{([\s\S]*?)\n\}/.exec(index)?.[1] ?? ''
  it('draws the ring on ::after, exactly as today: 2 px foreground at a 3 px offset, fading in over --dur-fast', () => {
    expect(block).toMatch(/:focus-visible::after \{[^}]*outline: 2px solid var\(--foreground\); outline-offset: 3px;[^}]*animation: focus-ring-in var\(--dur-fast\) var\(--ease-out-soft\) both;/)
    expect(block).toMatch(/:focus-visible \{[^}]*outline: none;/)
  })
  it('animates opacity only, and only inside the reduced-motion query', () => {
    expect(index).toMatch(/@keyframes focus-ring-in \{ from \{ opacity: 0; \} \}/)
    expect(index.replace(block, '')).not.toMatch(/focus-ring-in var/)
  })
  it('leaves fields, positioned controls, phone links and the landing page on the instant outline', () => {
    for (const kept of ['.absolute', '.fixed', '.sticky', '.skip-link', '.phone-sheet-close', '.phone a[href]', '.poster *']) expect(block).toContain(kept)
    expect(block).not.toMatch(/:where\([^)]*\b(input|select|textarea)\b[^)]*\)\s*:not/)
  })
  it('leaves controls that clip their own ::after, and the phone bars, on the instant outline in all three rules (code review round 2)', () => {
    const lists = [...block.matchAll(/:not\((\[data-focus-ring\][^)]*)\)/g)].map(m => m[1])
    expect(lists).toHaveLength(3)
    for (const list of lists) for (const kept of ['.truncate', '.overflow-hidden', '.overflow-auto', '.overflow-x-auto', '.phone-navbar *', '.phone-tabbar *']) expect(list).toContain(kept)
  })
  it('draws the ring inside the phone bars, so it stays clear of the screen edge and the bar hairlines (design review round 2)', () => {
    expect(index).toMatch(/\.phone \.phone-navbar :focus-visible, \.phone \.phone-tabbar :focus-visible \{ outline-offset: -2px; \}/)
  })
  it('rounds the ring on a bottom-menu tab, like every other ring follows its control (design review round 3)', () => {
    expect(index).toMatch(/\.phone \.phone-tabbar \.phone-tab:focus-visible \{ border-radius: 16px; \}/)
  })
})

describe('a short screen scrolls a page as one', () => {
  const phone = readFileSync('src/components/phone/phone.css', 'utf8')

  it('follows the class the shell sets, which the keyboard cannot change while the owner types', () => {
    expect(readFileSync('src/App.tsx', 'utf8')).toMatch(/height === 'short' \? 'short-screen ' : 'short-screen low-screen '/)
    expect(phone).toContain('.phone.short-screen .short-page { overflow-y: auto; }')
    expect(phone).toContain('.phone.short-screen .short-page .short-flow { flex: 1 0 auto; height: auto; min-height: 0; overflow: visible; }')
    expect(phone).toContain('.phone.short-screen:not(.low-screen) {')
  })

  it('keeps content clear only of the bars a page has: DocBot has no tabs', () => {
    expect(phone).toMatch(/\.short-page:has\(\.short-top\) \{ --over-top: /)
    expect(phone).toMatch(/\.short-page:has\(\.short-bottom\) \{ --over-bottom: /)
    expect(phone).not.toMatch(/\.short-page \{ --over/)
  })

  it('is decided nowhere else: no query asks for a height in rem, or for 20 or 40 rem in px', () => {
    const query = /\(\s*(?:(?:min-|max-)?height\s*(?::|[<>]=?)\s*(?:[\d.]+rem|320px|640px)|[\d.]+rem\s*[<>]=?\s*height)|\b(?:min|max)-h(?:eight)?-\[[^\]]*\]:/
    expect(query.test('@media not all and (min-height: 40rem) {')).toBe(true)
    expect(query.test('@media (height < 640px) {')).toBe(true)
    expect(query.test('.a { min-height: 3rem; }')).toBe(false)
    const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter(file => /\.(?:css|[jt]sx?)$/.test(file) && !file.includes('.test.'))
    expect(files.filter(file => query.test(readFileSync('src/' + file, 'utf8')))).toEqual([])
  })

  it('is one rule that the document page and DocBot share', () => {
    for (const page of ['DocumentDetail', 'AskAI']) {
      const source = readFileSync(`src/pages/${page}.tsx`, 'utf8')
      for (const name of ['short-page', 'short-flow', 'short-bottom']) expect(source, `${page} ${name}`).toContain(name)
    }
  })
})

const pixelBreakpoint = /(?:\(\s*(?:min-|max-)?width\s*(?::|[<>]=?)\s*|\b(?:min|max)-\[)(639|640|767|768|1023|1024|1199|1200|1279|1280)px\b/gi

it('detects Tailwind pixel variants as well as media queries', () => {
  const classes = 'min-[768px]:grid max-[1023px]:hidden w-[1280px] min-[75rem]:flex'
  expect([...classes.matchAll(pixelBreakpoint)].map(match => match[1])).toEqual(['768', '1023'])
})

it('keeps app layout queries in step with the rem breakpoints', () => {
  const offenders: string[] = []
  for (const file of readdirSync('src', { recursive: true, encoding: 'utf8' })) {
    if (!/\.(?:css|[jt]sx?)$/.test(file) || file.includes('.test.')) continue
    const source = readFileSync('src/' + file, 'utf8')
    // SafeDoor.css and landing.css size public artwork independently of the app's 40rem phone margins.
    const appMargins = /(^|[/\\])(phone|index)\.css$/.test(file)
    for (const [, pixels] of source.matchAll(pixelBreakpoint)) {
      if (appMargins || Number(pixels) > 640) offenders.push(file + ' ' + pixels)
    }
  }
  expect(offenders).toEqual([])
})

/** Text sizes that ignore the browser's own text size: a px size in a class, a CSS rule or an inline style. */
function fixedTextSizes(source: string): string[] {
  const lines = source.split(/\r?\n/)
  // Text drawn as part of a picture stays in proportion to it. A comment on its line or the line before must say so.
  const picture = (at: number) => {
    const i = source.slice(0, at).split('\n').length - 1
    return /\/\* picture text: \S.*\*\//.test(lines[i]) || /^\s*\/\* picture text: \S.*\*\/\s*$/.test(lines[i - 1] ?? '')
  }
  // Whole declarations, which can run over several lines.
  return [
    ...source.matchAll(/\btext-\[(?:length:)?([^\]]*\dpx[^\]]*)\]/g),
    ...source.matchAll(/(?<![\w-])font(?:-size)?:\s*([^;}]*\dpx[^;}]*)/g),
    ...source.matchAll(/\bfontSize:\s*(\d[\d.]*|['"][^'"]*\dpx[^'"]*['"])/g),
    ...source.matchAll(/\bfont-?[sS]ize=(["'{]+\d[\d.]*(?:px)?["'}]+)/g),
  ].filter(match => !picture(match.index))
    .map(match => match[1].trim().replace(/\s+/g, ' '))
    // A floor in px under a size in rem still grows with the text.
    .filter(size => !/^max\(\d+px, (?:[\d.]+rem|min\([\d.]+rem, [\d.]+vw\))\)$/.test(size))
}

describe('text follows the size set in the browser', () => {
  it('finds a fixed size in a class, a rule or an inline style', () => {
    expect(fixedTextSizes('<p className="lg:text-[30px] text-[0.8125rem] w-[20px]">')).toEqual(['30px'])
    expect(fixedTextSizes('.a { font-size: 13px; line-height: 20px; }')).toEqual(['13px'])
    expect(fixedTextSizes('.a { font-size: clamp(16px, 1.4vw, 1.2rem); }')).toEqual(['clamp(16px, 1.4vw, 1.2rem)'])
    expect(fixedTextSizes('.a {\n  font: 13px/1.8\n    ui-monospace, monospace;\n}\n.b {\n  font-size:\n    clamp(1rem,\n      2vw, 19px);\n}')).toEqual(['13px/1.8 ui-monospace, monospace', 'clamp(1rem, 2vw, 19px)'])
    expect(fixedTextSizes("style={{ fontSize: 12 }} tick={{ fontSize: '0.75rem' }}")).toEqual(['12'])
    expect(fixedTextSizes('<text fontSize="9">')).toEqual(['"9"'])
    expect(fixedTextSizes('input { font-size: max(16px, 1rem); }')).toEqual([])
    expect(fixedTextSizes('input { font-size: max(16px, min(1rem, 7vw)); }')).toEqual([])
    expect(fixedTextSizes('/* picture text: engraved on the door */\n.a { font-size: 9px; }')).toEqual([])
  })

  it('has no fixed text size in src', () => {
    const offenders: string[] = []
    for (const file of readdirSync('src', { recursive: true, encoding: 'utf8' })) {
      if (!/\.(?:css|[jt]sx?)$/.test(file) || file.includes('.test.')) continue
      for (const size of fixedTextSizes(readFileSync('src/' + file, 'utf8'))) offenders.push(file.replace(/\\/g, '/') + ' ' + size)
    }
    expect(offenders).toEqual([])
  })
})
