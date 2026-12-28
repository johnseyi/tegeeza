# Third-party notices

## shadcn/ui

`src/components/ui/button.tsx` is adapted from shadcn/ui (https://github.com/shadcn-ui/ui).

MIT License

Copyright (c) 2023 shadcn

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

Third-party npm dependencies retain their own licenses in `node_modules`.

## Phosphor Icons

- Source: `@phosphor-icons/core` 2.1.1 (https://phosphoricons.com), MIT License,
  Copyright (c) 2023 Phosphor Icons.
- Use: the path data of the icons the app needs is vendored (no package dependency) in
  `src/components/icons.tsx` and `src/features/guest/lite-icons.ts`.
- Licence text: `src/components/phosphor-LICENSE.txt`.

## Inter

- Source: Inter variable font, Latin subset, as published in `@fontsource-variable/inter` 5.3.2
  (https://rsms.me/inter), SIL Open Font License 1.1, Copyright (c) The Inter Project Authors.
- Use: self-hosted from `src/app/fonts/inter-latin-wght-normal.woff2` through Next.js's built-in
  local font loader (never fetched from a third party). Staff pages only; the lightweight guest
  page uses the device font.
- Licence text: `src/app/fonts/Inter-OFL.txt`.
