FROM php:8.4-fpm-alpine

RUN apk add --no-cache nginx tini curl ca-certificates \
    && if ! php -m | grep -qi '^curl$'; then \
         apk add --no-cache --virtual .build-deps $PHPIZE_DEPS curl-dev \
         && docker-php-ext-install curl \
         && apk del .build-deps; \
       fi \
    && cp "$PHP_INI_DIR/php.ini-production" "$PHP_INI_DIR/php.ini"

ENV SESSION_SAVE_PATH=/dev/shm/er-dashboard-sessions
WORKDIR /app
COPY public ./public
COPY src ./src
COPY index.html ./index.html
COPY docker/nginx.conf /etc/nginx/nginx.conf
COPY docker/php.ini /usr/local/etc/php/conf.d/zz-dashboard.ini
COPY docker/php-fpm.conf /usr/local/etc/php-fpm.d/zz-dashboard.conf
COPY docker/start-dashboard.sh /usr/local/bin/start-dashboard

RUN chmod 755 /usr/local/bin/start-dashboard \
    && php -r 'foreach (["curl", "json", "session", "openssl"] as $ext) { if (!extension_loaded($ext)) { exit(1); } }' \
    && find /app/src /app/public -name '*.php' -print0 | xargs -0 -n 1 php -l \
    && php -l /app/index.html \
    && nginx -t \
    && php-fpm -t

EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD curl --fail --silent http://127.0.0.1/health || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["/usr/local/bin/start-dashboard"]
