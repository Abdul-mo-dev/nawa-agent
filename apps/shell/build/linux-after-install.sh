#!/bin/sh
# Modified for Nawa: product branding and upgrade compatibility.
# deb/rpm post-install: expose the nawa command line shipped inside the app.
# Only an absent name, a dead link or a link into our own install dir is taken
# over; anything else at /usr/bin/nawa belongs to another program (upstream issue #893).
set -e
launcher="/opt/Nawa/resources/cli/nawa"
link="/usr/bin/nawa"
[ -x "$launcher" ] || exit 0
if [ -L "$link" ]; then
  case "$(readlink "$link")" in
    /opt/Nawa/*) ;;
    *) [ -e "$link" ] && { echo "nawa: $link is another program, left as is; run: ln -s $launcher $link" >&2; exit 0; } ;;
  esac
elif [ -e "$link" ]; then
  echo "nawa: $link is another program, left as is; run: ln -s $launcher $link" >&2
  exit 0
fi
ln -sfn "$launcher" "$link"
exit 0
