# TÜR·3D İKLİM AI — Design System

## 1. Aesthetic Direction & Domain Persona
- **Archetype:** Scientific Cartographic & Geospatial Decision Instrument (TÜBİTAK 4006).
- **Palette Philosophy:** Grounded Anatolian basalt-graphite surfaces (`#0b0f14`, `#10161d`, `#151d26`) paired with mineral emerald (`#10b981`, `#34d399`) and ochre amber (`#f59e0b`, `#fbbf24`) — zero neon purple/cyan gradients, zero chromatic glow shadows, zero gradient text.

## 2. Typography
- **Primary Sans:** `IBM Plex Sans` (400, 500, 600, 700)
- **Scientific & Tabular Mono:** `IBM Plex Mono` (500, 600, 700) with `font-variant-numeric: tabular-nums`
- **Type Scale:** `12px`, `13px`, `14px`, `16px`, `19px`, `20px`, `23px` (strictly >= 12px floor across all controls/labels, 14px body copy, >= 1.35x step hierarchy).

## 3. Colors
- **Surfaces:** `#0b0f14`, `#0a1017`, `#10161d`, `#151d26`, `#1b2530`
- **Text:** `#f8fafc`, `#ffffff`, `#e2e8f0`, `#cbd5e1`, `#94a3b8`
- **Accents:** `#10b981`, `#34d399`, `#ecfdf5`, `#064e3b`, `#f59e0b`, `#fbbf24`, `#fffbeb`, `#78350f`, `#60a5fa`, `#dbeafe`, `#fb7185`, `#e11d48`

## 4. Radii & Motion
- **Rounded Scale:** `6px`, `8px`, `10px`, `12px`, `14px`, `99px`
- **Motion:** Exponential quart deceleration `cubic-bezier(0.25, 1, 0.5, 1)` animating only compositor/paint properties (`transform`, `opacity`, `background-color`, `border-color`, `color`). Progress bars use `transform: scaleX(...)` with zero layout reflow.
