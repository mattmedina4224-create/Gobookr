#!/usr/bin/env bash
# Downloads the listed Pexels photos from Pexels' public image CDN (the same file the "Free download"
# button serves), records the original size and checksum, and stores a high-quality master capped at
# 3000px on the long edge for cropping. No search pages are scraped.
set -eu
mkdir -p assets/photo-candidates
echo "category,pexels_id,original_width,original_height,original_bytes,original_sha256,source_url,file_url" > assets/photo-candidates/manifest-round2.csv
grep -v '^#' qa/pexels-candidates.txt | while read -r cat id; do
  [ -n "$id" ] || continue
  url="https://images.pexels.com/photos/$id/pexels-photo-$id.jpeg"
  if curl -sfL -o /tmp/orig.jpg "$url"; then
    bytes=$(stat -c%s /tmp/orig.jpg); sha=$(sha256sum /tmp/orig.jpg | cut -d' ' -f1)
    dims=$(python3 -c "
from PIL import Image, ImageOps
im=ImageOps.exif_transpose(Image.open('/tmp/orig.jpg')).convert('RGB'); w,h=im.size
im.thumbnail((3000,3000)); im.save('assets/photo-candidates/$cat-$id.jpg', quality=92); print(f'{w},{h}')")
    echo "$cat,$id,$dims,$bytes,$sha,https://www.pexels.com/photo/$id/,$url" >> assets/photo-candidates/manifest-round2.csv
    echo "OK $cat $id $dims $bytes"
  else
    echo "FAIL $cat $id"
  fi
done
