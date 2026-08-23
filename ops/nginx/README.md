# Public Nginx edge

`production-edge.conf.example` is a template for the reverse proxy that sits
in front of the production-like Compose stack. It is intentionally a template:
the repository must not contain a real domain, certificate, private key, or
scraper allowlist.

## Deploy

1. Set `FRONTEND_BIND_ADDRESS=127.0.0.1` and expose the Compose frontend only
   on its loopback port.
2. Copy the template into the external Nginx `http` include directory.
3. Replace `monitoring.example.com` and both certificate paths with the
   approved domain and a certificate delivered by the platform/certificate
   manager. Keep TLS 1.2/1.3 only.
4. Set `CORS_ALLOWED_ORIGINS` and
   `LIVETAIL_ALLOWED_ORIGIN_PATTERNS` to the exact `https://` origin used by
   the UI. Do not use `*` with credentials.
5. Validate and reload without printing configuration secrets:

   ```bash
   nginx -t
   nginx -s reload
   ```

The port 80 server redirects to HTTPS. Enable HSTS only after the certificate,
DNS, redirect, and subdomain policy have been verified in staging. If the
certificate manager needs an HTTP ACME challenge, add a narrow challenge
location before enabling the redirect and remove it after issuance.

## Validation checklist

```bash
curl --fail --silent --show-error --head https://monitoring.example.com/health
curl --fail --silent --show-error https://monitoring.example.com/health/readiness
curl --include --max-time 10 https://monitoring.example.com/actuator/prometheus
```

The first two endpoints are public liveness/readiness signals. The Actuator
request must return `404` at this public edge. Prometheus should scrape the
backend over its private network using `ops/nginx/actuator-metrics.conf` or a
direct private service address; never make `/actuator/prometheus` public.

The `/ws-logs` location forwards `Upgrade` and `Connection` headers and keeps
the connection open for STOMP heartbeats. A staging WebSocket client must still
prove the upgrade and authenticated subscription; this file alone is not that
runtime evidence.
