#!/bin/sh
# Вписывает e-mail в политику конфиденциальности и публикует сайт.
# Запуск: ./publish-privacy.sh (спросит почту)
set -e
if [ -z "$EMAIL" ]; then printf "Введите e-mail для политики и нажмите Enter: "; read -r EMAIL; fi
case "$EMAIL" in *@*.*) ;; *) echo "Похоже, это не e-mail. Запустите ещё раз."; exit 1;; esac
cd "$(dirname "$0")"
sed -i '' "s/{{EMAIL}}/$EMAIL/g" docs/privacy.html
git add -A
git commit -q -m "Политика конфиденциальности"
git push -q
WRANGLER_HIDE_BANNER=true npx wrangler deploy >/dev/null 2>&1 && echo "Готово: сайт и сервер обновлены"
