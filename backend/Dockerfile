FROM php:8.5-apache-bookworm

RUN apt-get update \
    && apt-get install -y --no-install-recommends libpq-dev libonig-dev \
    && docker-php-ext-install -j"$(nproc)" pdo_pgsql bcmath mbstring \
    && php -r 'exit(defined("PASSWORD_ARGON2ID") ? 0 : 1);' \
    && rm -rf /var/lib/apt/lists/*

COPY backend/docker/apache.conf /etc/apache2/sites-available/000-default.conf
COPY backend/docker/php.ini /usr/local/etc/php/conf.d/finanzas.ini
COPY backend/ /var/www/html/
WORKDIR /var/www/html
