FROM oven/bun:1.4.4

WORKDIR /app

# Install fonts and Chromium before the base package upgrades so each has its own reusable layer.
RUN --mount=type=cache,target=/var/lib/apt/lists \
    apt-get update && apt-get install -y --no-install-recommends fonts-liberation fonts-noto-color-emoji fonts-noto-cjk p11-kit-modules && \
    rm -rf /var/log/apt /var/log/dpkg.log /var/log/alternatives.log /var/cache/ldconfig/aux-cache

# NSS reads its roots from the CA bundle mounted at run time, the wrapper flags hide headless Chromium’s markers from pages, and the policy stops background component downloads.
RUN --mount=type=cache,target=/var/lib/apt/lists \
    apt-get update && apt-get install -y --no-install-recommends chromium && \
    ln -sf pkcs11/p11-kit-trust.so "/usr/lib/$(uname -m)-linux-gnu/libnssckbi.so" && \
    printf 'set -- --no-sandbox --disable-blink-features=AutomationControlled --window-size=1440,900 "--screen-info={0,0 1920x1080}" "--user-agent=Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/%s.0.0.0 Safari/537.36" "$@"\n' \
      "$(chromium --product-version | cut -d. -f1)" > /etc/chromium.d/3b && \
    mkdir -p /etc/chromium/policies/managed && echo '{"ComponentUpdatesEnabled":false}' > /etc/chromium/policies/managed/3b.json && \
    rm -rf /var/log/apt /var/log/dpkg.log /var/log/alternatives.log /var/cache/ldconfig/aux-cache && \
    rm -f /etc/machine-id /var/lib/dbus/machine-id

RUN --mount=type=cache,target=/var/lib/apt/lists \
    apt-get update && apt-get install -y --no-install-recommends curl jq sqlite3 apt base-files libc6 libc-bin tzdata zlib1g libzstd1 libxml2 libssl3t64 openssl openssl-provider-legacy passwd login.defs && \
    rm -rf /var/log/apt /var/log/dpkg.log /var/log/alternatives.log /var/cache/ldconfig/aux-cache && \
    ln -s /usr/local/bin/bun ./bun
COPY package.json* bun.lock* ./
RUN --mount=type=cache,target=/root/.bun/install/cache --mount=type=tmpfs,target=/tmp \
  if [ -f package.json ]; then bun install; fi
COPY --link . .

CMD ["bun", "./script.ts"]
