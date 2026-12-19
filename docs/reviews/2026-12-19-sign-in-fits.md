# The sign-in screens on a laptop, 19 December 2026

On a laptop's window (wide, but only 720 to 860 px high) the sign-in page was cut off at its foot
and the picture's words sat below the fold. Each picture below shows before on the left and after on
the right, at 1280×720, 1440×800 and 1512×860, with every way to sign in switched on.

| Screen               | Before and after                                             |
| -------------------- | ------------------------------------------------------------ |
| Sign in              | ![Sign in](2026-12-19-sign-in-fits/sign-in.webp)             |
| Create an account    | ![Create an account](2026-12-19-sign-in-fits/sign-up.webp)   |
| Invitation to a deck | ![Invitation](2026-12-19-sign-in-fits/deck-invitation.webp)  |
| Password link        | ![New password](2026-12-19-sign-in-fits/reset-password.webp) |
| Landing page         | ![Landing page](2026-12-19-sign-in-fits/landing.webp)        |

- The landing page's phone touched the foot of a 1280×720 window; its first section now starts
  32 px higher on windows up to 800 px high. The use-case, self-hosting and privacy pages showed
  their whole heading at every size and are unchanged.
- Sign-in on phones, tablets and windows over 900 px high (320×640, 390×844, 844×390, 768×1024,
  1024×1366, 1440×1200, 1920×1080, 1920×1200) was the same as before, pixel for pixel
  (compared once by hand, in Chromium; no test repeats it).
- Windows 900 to 1111 px wide and 600 to 900 px high now show the form and the picture side by side;
  they were stacked before, so the picture was below the fold.
- `e2e/tests/fits.spec.ts` checks the laptop sizes, and 1000×750 and 900×720, in three browsers;
  `DAYMARK_SHOTS=<folder>` saves its screenshots.

Known limit: an error message adds a few lines, so the fullest forms may scroll a little at 720 px
while one shows. The picture stays in place.
