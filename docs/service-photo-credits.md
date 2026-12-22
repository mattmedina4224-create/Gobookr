# Editorial photo refresh (Dec 2026, preview only)

Homepage hero, "Browse by service" tiles, "How booking works", popular-specialty chips and search service
shortcuts now use one consistent set of real photographs from Pexels (design/launch-polish, PR #336).
Not for production until the owner approves and each license below is confirmed.

- **Source:** the owner's "Tovara Photo Refresh" package, Dec 17, 2026. Masters are in
  `assets/editorial-masters/` (the package's exposure-curve edits of the Pexels originals, 1600px).
- **Processing:** `scripts/editorial-photos.py` with `assets/editorial-masters/plan.json`. White balance,
  exposure curve, gentle contrast and saturation, crop, resize, WebP + AVIF. Global tone and colour
  adjustments only; nothing is generated.
- **AI-assisted versions not used:** the package's nine top-level "brightened" images were compared
  with their originals and are re-rendered (hands, lashes and background details shift), so they are
  not untouched photographs. Under the no-AI-imagery rule they are left out. The same photos are used
  here from the real originals instead.
- **License:** Pexels License (https://www.pexels.com/license/): free commercial use and modification,
  no attribution required, no implied endorsement. **Each photo page still has to be checked** (source
  URL, photographer, no AI label) before production. Pexels could not be reached from the build
  environment on Dec 17, 2026. Status per photo: `assets/editorial-masters/credits.csv`
  (`license_verified`).
- **Photographer names:** the handles below come from the package file names. Replace them with display
  names when the pages are checked.
- **Unchanged (no new photo in the package):** Waxing, Threading, Massage, Spray Tan (placeholder) and
  Permanent Makeup tiles. The massage chip and search shortcut now use the existing licensed massage
  tile photo (Pexels #3764568) in place of the earlier AI-generated massage image.
- **Placement rule:** these photos illustrate services only and never appear on a professional's or
  business's listing.

| Used on | Pexels handle | Photo |
| --- | --- | --- |
| Homepage hero (large) | `shkrabaanthony` | [#5178051](https://www.pexels.com/photo/5178051/) |
| Homepage hero (top) | `bulat843-1243575272` | [#32329615](https://www.pexels.com/photo/32329615/) |
| Homepage hero (bottom) | `rdne` | [#7755216](https://www.pexels.com/photo/7755216/) |
| Barbers tile; Skin fade / Beard trim chips; search shortcut | `danielcosma` | [#34702982](https://www.pexels.com/photo/34702982/) |
| Hairstylists tile; Silk press chip; search "Hair" shortcut | `by-natallia-311038782` | [#13714796](https://www.pexels.com/photo/13714796/) |
| Hair Colorists tile; Balayage chip | `maria-geller-801267` | [#2799605](https://www.pexels.com/photo/2799605/) |
| Nail Technicians tile; Russian manicure chip; search shortcut | `maxi-leiva-288925580` | [#18112333](https://www.pexels.com/photo/18112333/) |
| Lash Technicians tile; Lash extensions chip; search shortcut | `31299941` | [#8554941](https://www.pexels.com/photo/8554941/) |
| Eyebrow Technicians tile; Brow lamination chip; search shortcut | `shkrabaanthony` | [#5177994](https://www.pexels.com/photo/5177994/) |
| Estheticians / Skincare tile | `shvetsa` | [#5069493](https://www.pexels.com/photo/5069493/) |
| Tattoo Artists tile; Fine-line tattoo chip; search shortcut | `asysin` | [#8922453](https://www.pexels.com/photo/8922453/) |
| Makeup Artists tile | `thisisjooh` | [#32754976](https://www.pexels.com/photo/32754976/) |
| Wedding Beauty tile; Bridal makeup chip | `esma-atak-46104031` | [#20369983](https://www.pexels.com/photo/20369983/) |
| How booking works: step 1 | `artbovich` | [#7750114](https://www.pexels.com/photo/7750114/) |
| How booking works: step 2 | `cottonbro` | [#3993116](https://www.pexels.com/photo/3993116/) |
| How booking works: step 3 | `n-voitkevich` | [#5128230](https://www.pexels.com/photo/5128230/) |

# Service tile photography

Photos for the homepage "Browse by service" carousel. Every image is a real photograph from Pexels, used under the [Pexels License](https://www.pexels.com/license/) (free commercial use and modification; attribution not required; no implied endorsement; may not be resold unaltered or used in a trademark). Credits are kept here anyway.

Downloaded Nov 30, 2026 from the Pexels image CDN (the file behind each photo's free-download button) by a GitHub job, with the owner's approval. `assets/service-photo-masters/` keeps a 3000px master of each (the full-size original stays at the source URL; its size and SHA-256 are in `credits.csv`). Tiles are square crops resized to 1600px and 720px, in WebP and AVIF. All licenses checked Nov 30, 2026.

These photos illustrate service categories only (homepage carousel and category navigation). They must not be used on professional profiles, portfolios, business pages or search-result cards, where they could be mistaken for a real professional's work.

| Service | Photographer | Pexels photo | Original size |
| --- | --- | --- | --- |
| Barbers | Th2city Santana | [#1836983](https://www.pexels.com/photo/barber-cutting-man-s-hair-1836983/) | 3456×5184 |
| Hairstylists | RDNE Stock project | [#7755223](https://www.pexels.com/photo/woman-getting-a-new-haircut-7755223/) | 6536×4357 |
| Hair Colorists | Maria Geller | [#4981476](https://www.pexels.com/photo/close-up-shot-of-an-applying-hair-coloring-4981476/) | 6000×4000 |
| Nail Technicians | Gabriel Puyén | [#6135696](https://www.pexels.com/photo/a-person-applying-nail-polish-on-a-fingernail-6135696/) | 6000×4000 |
| Lash Technicians | Nataliya Vaitkevich | [#5128220](https://www.pexels.com/photo/person-working-on-eyelash-of-a-woman-5128220/) | 3486×5229 |
| Eyebrow Technicians | Nataliya Vaitkevich | [#8558248](https://www.pexels.com/photo/a-person-plucking-the-woman-s-eyebrow-8558248/) | 3755×5633 |
| Waxing Specialists | Grove Brands | [#15764070](https://www.pexels.com/photo/a-person-is-using-a-purple-dye-on-a-pot-15764070/) | 6000×4000 |
| Estheticians / Skincare | Gustavo Fring | [#7446671](https://www.pexels.com/photo/woman-getting-a-facial-treatment-7446671/) | 5760×3840 |
| Threading Specialists | Antoni Shkraba | [#5177995](https://www.pexels.com/photo/woman-in-black-and-white-striped-shirt-getting-an-eyebrow-threading-5177995/) | 4000×2667 |
| Tattoo Artists | Janusz Mitura | [#15591579](https://www.pexels.com/photo/woman-making-tattoo-to-man-15591579/) | 6192×4128 |
| Massage Therapists | Andrea Piacquadio | [#3764568](https://www.pexels.com/photo/selective-focus-photo-of-woman-getting-a-massage-3764568/) | 7680×5120 |
| Makeup Artists | Chalo Garcia | [#7510154](https://www.pexels.com/photo/makeup-artist-s-hand-stroking-brush-on-woman-s-face-7510154/) | 4000×6000 |
| Wedding Beauty | César Valeu | [#1900578](https://www.pexels.com/photo/person-holding-woman-s-hair-1900578/) | 6000×4000 |
| Permanent Makeup Artists (awaiting owner approval) | Thanh Cong Le | [#16057715](https://www.pexels.com/photo/woman-face-at-beautician-16057715/) | 4752×3168 |

## Not yet photographed

- **Spray Tan Specialists:** placeholder. No real, free-license photo of a technician applying a spray tan was found on Pexels, Unsplash or Pixabay (rechecked Nov 30: only beach, sunscreen and spray-paint images; Unsplash+ and Freepik results are paid or attribution-bound). Needs a paid stock license or a commissioned photo with a model release. The Bronze Boss photo is not to be used without permission.
- Studio photos from Chalice Tattoo Co, Little Pricks Tattoo and Bronze Boss are not used.

## Replaced

- Barber and hairstylist tiles were AI-generated (see `docs/category-imagery.md`); replaced.
- Nails, lashes and brows tiles had no recorded photo ID or came from screenshots; replaced with documented Pexels photos.
- Tattoo (Pexels #6593456) and massage (#3764568) were licensed but stored at 720px; massage re-downloaded at full size, tattoo replaced with a female artist (interim).

Other homepage images (hero collage, specialty chips, steps) are unchanged by this work.
