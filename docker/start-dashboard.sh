#!/bin/sh
set -eu

# Native PHP session files are shared by FPM workers, in container RAM only.
mkdir -p /dev/shm/er-dashboard-sessions /run/nginx
chown www-data:www-data /dev/shm/er-dashboard-sessions
chmod 700 /dev/shm/er-dashboard-sessions
php-fpm -t
nginx -t

php_pid=''
nginx_pid=''
cleanup() {
    trap - EXIT TERM INT
    if [ -n "$nginx_pid" ]; then kill -QUIT "$nginx_pid" 2>/dev/null || true; fi
    if [ -n "$php_pid" ]; then kill -QUIT "$php_pid" 2>/dev/null || true; fi
    if [ -n "$nginx_pid" ]; then wait "$nginx_pid" 2>/dev/null || true; fi
    if [ -n "$php_pid" ]; then wait "$php_pid" 2>/dev/null || true; fi
}
trap cleanup EXIT
trap 'exit 143' TERM
trap 'exit 130' INT

php-fpm --nodaemonize &
php_pid=$!
nginx -g 'daemon off;' &
nginx_pid=$!

# BusyBox ash supports wait -n. Exit if either service stops; restart the container.
set +e
wait -n "$php_pid" "$nginx_pid"
status=$?
set -e
exit "$status"
