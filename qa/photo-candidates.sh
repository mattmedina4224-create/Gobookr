#!/usr/bin/env bash
# Read-only: finds candidate stock photos on Pexels search pages and prints labelled contact sheets
# (small thumbnails) as base64 in the job log for human review. Nothing is committed or published.
set -u
UA='Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
mkdir -p out
declare -A TERMS=(
  [barber]="barber barber-haircut"
  [stylist]="hairdresser hair-stylist"
  [colorist]="hair-coloring hair-foils"
  [nails]="manicure nail-technician"
  [lashes]="eyelash-extensions lash-extensions"
  [brows]="eyebrow-tinting brow-lamination"
  [waxing]="waxing wax-hair-removal"
  [esthetician]="esthetician facial-treatment"
  [spraytan]="spray-tan airbrush-tan"
  [pmu]="microblading permanent-makeup lip-blush"
  [threading]="eyebrow-threading threading"
  [tattoo]="tattoo-artist female-tattoo-artist"
  [massage]="massage-therapist massage"
  [makeup]="makeup-artist makeup-application"
  [wedding]="bridal-hair bride-getting-ready"
)
for cat in "${!TERMS[@]}"; do
  : > "out/$cat.ids"
  for term in ${TERMS[$cat]}; do
    code=$(curl -sL -A "$UA" -H 'Accept-Language: en-US,en;q=0.9' -H 'Accept: text/html' -o "out/$cat-$term.html" -w '%{http_code}' "https://www.pexels.com/search/$term/?orientation=square")
    n=$(grep -o 'images.pexels.com/photos/[0-9]*' "out/$cat-$term.html" | sort -u | wc -l)
    echo "SEARCH $cat $term http=$code ids=$n"
    grep -o 'images.pexels.com/photos/[0-9]*' "out/$cat-$term.html" | sed 's#.*/##' >> "out/$cat.ids"
  done
  awk '!s[$0]++' "out/$cat.ids" | head -16 > "out/$cat.top"
  mkdir -p "out/$cat"
  while read -r id; do
    curl -sfL -A "$UA" "https://images.pexels.com/photos/$id/pexels-photo-$id.jpeg?auto=compress&cs=tinysrgb&w=360&h=360&fit=crop" -o "out/$cat/$id.jpg" || rm -f "out/$cat/$id.jpg"
  done < "out/$cat.top"
  if ls out/$cat/*.jpg >/dev/null 2>&1; then
    montage -label '%t' -pointsize 18 -geometry 300x300+6+6 -tile 4x out/$cat/*.jpg -quality 70 "out/sheet-$cat.jpg"
    echo "SHEET-BEGIN $cat"; base64 -w 2000 "out/sheet-$cat.jpg" | sed 's/^/SHEET-DATA /'; echo "SHEET-END $cat"
  fi
done
