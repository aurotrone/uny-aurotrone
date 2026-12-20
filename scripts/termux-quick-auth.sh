#!/data/data/com.termux/files/usr/bin/bash






SERVER="${AUROTRONE_SERVER:-aurotrone-host}"

STATUS=$(ssh -o ConnectTimeout=5 "$SERVER" '$HOME/aurotrone/scripts/claude-auth-status.sh simple' 2>&1)

case "$STATUS" in
    OK)
        termux-toast -s "Auth OK"
        ;;
    *EXPIRING*)
        termux-vibrate -d 100
        termux-toast "Auth expiring soon - tap again if needed"
        ;;
    *EXPIRED*|*MISSING*)
        termux-vibrate -d 200
        termux-toast "Auth expired - opening console..."
        termux-open-url "https://console.anthropic.com/settings/api-keys"
        sleep 2
        termux-notification -t "Aurotrone Re-Auth" -c "After getting key, run: ssh $SERVER '~/aurotrone/scripts/mobile-reauth.sh'" --id aurotrone-auth
        ;;
    *)
        termux-toast "Connection error"
        ;;
esac
