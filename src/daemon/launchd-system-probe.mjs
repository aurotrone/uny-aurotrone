export const SYSTEM_LAUNCH_DAEMON_DIR = "/Library/LaunchDaemons";

export const systemLaunchDaemonShellProbe = `aurotrone_system_launchd_conflict=""
aurotrone_system_launchd_detail=""
aurotrone_system_launchd_target="system/$aurotrone_system_launchd_label"
aurotrone_system_launchd_dir="${SYSTEM_LAUNCH_DAEMON_DIR}"
aurotrone_query_system_launchd() {
  aurotrone_system_launchd_probe=$(launchctl print "$aurotrone_system_launchd_target" 2>&1)
  aurotrone_system_launchd_probe_status=$?
  if [ "$aurotrone_system_launchd_probe_status" -eq 0 ]; then
    aurotrone_system_launchd_conflict="$aurotrone_system_launchd_target"
    aurotrone_system_launchd_detail="loaded system LaunchDaemon $aurotrone_system_launchd_target"
  elif [ "$aurotrone_system_launchd_probe_status" -eq 126 ] || [ "$aurotrone_system_launchd_probe_status" -eq 127 ] || [ "$aurotrone_system_launchd_probe_status" -gt 128 ] ||
       ! printf '%s' "$aurotrone_system_launchd_probe" | /usr/bin/grep -Eiq 'could not find service|no such process|not found'; then
    aurotrone_system_launchd_conflict="$aurotrone_system_launchd_target"
    aurotrone_system_launchd_detail="could not verify $aurotrone_system_launchd_target (exit $aurotrone_system_launchd_probe_status): $aurotrone_system_launchd_probe"
  fi
}
aurotrone_query_system_launchd
if [ -z "$aurotrone_system_launchd_conflict" ]; then
  if [ ! -e "$aurotrone_system_launchd_dir" ]; then
    :
  elif [ ! -r "$aurotrone_system_launchd_dir" ] || [ ! -x "$aurotrone_system_launchd_dir" ]; then
    aurotrone_system_launchd_conflict="$aurotrone_system_launchd_dir"
    aurotrone_system_launchd_detail="could not inspect $aurotrone_system_launchd_dir"
  else
    aurotrone_system_launchd_entries=""
    if aurotrone_system_launchd_entries=$(/usr/bin/mktemp "\${TMPDIR:-/tmp}/aurotrone-launchd-scan.XXXXXX" 2>&1); then
      if /usr/bin/find "$aurotrone_system_launchd_dir" -mindepth 1 -maxdepth 1 -name '*.plist' -print0 >"$aurotrone_system_launchd_entries"; then
        while IFS= read -r -d '' aurotrone_system_launchd_plist; do
          if [ ! -r "$aurotrone_system_launchd_plist" ]; then
            continue
          fi
          if [ ! -f "$aurotrone_system_launchd_plist" ]; then
            aurotrone_system_launchd_conflict="$aurotrone_system_launchd_plist"
            aurotrone_system_launchd_detail="not a regular system LaunchDaemon plist: $aurotrone_system_launchd_plist"
            break
          fi
          if aurotrone_system_launchd_plist_label=$(/usr/bin/plutil -extract Label raw -expect string -n -o - -- "$aurotrone_system_launchd_plist" 2>&1; aurotrone_system_launchd_parse_status=$?; printf '.'; exit "$aurotrone_system_launchd_parse_status"); then
            aurotrone_system_launchd_plist_label=\${aurotrone_system_launchd_plist_label%.}
            if [ "$aurotrone_system_launchd_plist_label" != "$aurotrone_system_launchd_label" ]; then
              continue
            fi
            aurotrone_system_launchd_conflict="$aurotrone_system_launchd_plist"
            aurotrone_system_launchd_detail="installed same-label system LaunchDaemon plist $aurotrone_system_launchd_plist"
            break
          elif [ "$?" -eq 1 ] && /usr/bin/plutil -lint -- "$aurotrone_system_launchd_plist" >/dev/null 2>&1; then
            continue
          else
            aurotrone_system_launchd_snapshot=$(/usr/bin/mktemp "\${TMPDIR:-/tmp}/aurotrone-launchd-plist.XXXXXX")
            if [ -n "$aurotrone_system_launchd_snapshot" ]; then
              /usr/bin/perl -e '
use strict;
use Fcntl qw(O_RDONLY O_NONBLOCK);
use Errno qw(EACCES EPERM ENOENT ENOTDIR);
sub read_failed {
  my $code = 0 + $!;
  exit(($code == EACCES || $code == EPERM) ? 77 :
       ($code == ENOENT || $code == ENOTDIR) ? 66 : 74);
}
$SIG{ALRM} = sub { exit 74; };
alarm 5;
sysopen(my $file, $ARGV[0], O_RDONLY | O_NONBLOCK) or read_failed();
-f $file or exit 74;
binmode $file;
binmode STDOUT;
my $total = 0;
while (1) {
  my $count = sysread($file, my $bytes, 65536);
  defined($count) or read_failed();
  last if !$count;
  $total += $count;
  $total <= 1048576 or exit 75;
  print STDOUT $bytes or exit 74;
}
close($file) or read_failed();
close(STDOUT) or exit 74;
' "$aurotrone_system_launchd_plist" >"$aurotrone_system_launchd_snapshot" 2>/dev/null
              aurotrone_system_launchd_read_status=$?
              if [ "$aurotrone_system_launchd_read_status" -eq 77 ] || [ "$aurotrone_system_launchd_read_status" -eq 66 ]; then
                /bin/rm -f "$aurotrone_system_launchd_snapshot"
                continue
              elif [ "$aurotrone_system_launchd_read_status" -eq 0 ]; then
                if aurotrone_system_launchd_plist_label=$(/usr/bin/plutil -extract Label raw -expect string -n -o - -- - <"$aurotrone_system_launchd_snapshot" 2>/dev/null; aurotrone_system_launchd_parse_status=$?; printf '.'; exit "$aurotrone_system_launchd_parse_status"); then
                  aurotrone_system_launchd_plist_label=\${aurotrone_system_launchd_plist_label%.}
                  /bin/rm -f "$aurotrone_system_launchd_snapshot"
                  if [ "$aurotrone_system_launchd_plist_label" != "$aurotrone_system_launchd_label" ]; then
                    continue
                  fi
                  aurotrone_system_launchd_conflict="$aurotrone_system_launchd_plist"
                  aurotrone_system_launchd_detail="installed same-label system LaunchDaemon plist $aurotrone_system_launchd_plist"
                  break
                elif [ "$?" -eq 1 ] && /usr/bin/plutil -lint -- - <"$aurotrone_system_launchd_snapshot" >/dev/null 2>&1; then
                  /bin/rm -f "$aurotrone_system_launchd_snapshot"
                  continue
                fi
              fi
              /bin/rm -f "$aurotrone_system_launchd_snapshot"
            fi
            aurotrone_system_launchd_conflict="$aurotrone_system_launchd_plist"
            aurotrone_system_launchd_detail="could not inspect system LaunchDaemon plist $aurotrone_system_launchd_plist: $aurotrone_system_launchd_plist_label"
            break
          fi
        done <"$aurotrone_system_launchd_entries"
      else
        aurotrone_system_launchd_conflict="$aurotrone_system_launchd_dir"
        aurotrone_system_launchd_detail="could not enumerate $aurotrone_system_launchd_dir"
      fi
      /bin/rm -f "$aurotrone_system_launchd_entries"
    else
      aurotrone_system_launchd_conflict="$aurotrone_system_launchd_dir"
      aurotrone_system_launchd_detail="could not create a secure system LaunchDaemon scan snapshot: $aurotrone_system_launchd_entries"
    fi
  fi
fi
`;
