# Error reporting

The backend reports unexpected errors to Sentry through `app/sentry` when
`SENTRY_DSN` is set. Errors a user caused are not reported.

## What an event carries

| Field                                                                 | Where             | Value                                                                                          |
| --------------------------------------------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------- |
| `server_name`                                                         | every event       | `SENTRY_NAME`: the machine's hostname, set in `piper-swarm`; the process's hostname when unset |
| `release`                                                             | every event       | `SENTRY_RELEASE`: the image tag (`sha-xxxxxxx`), baked into the image by CI                    |
| `environment`                                                         | every event       | `SENTRY_ENVIRONMENT`, `production` when unset                                                  |
| tag `component`                                                       | every event       | the entrypoint: `server`, `worker`, `periodic`, …                                              |
| tag `container`                                                       | every event       | the process's hostname, in Docker the container's id                                           |
| tag `workers`                                                         | worker processes  | the ids given to `-w`, comma-separated, or `all`                                               |
| tag `queue`, extra `job_id`, `attempt`, `max_attempts`                | failed queue jobs | the BullMQ job, without its payload                                                            |
| tags `pipeline`, `node`, `error_code`, … and extra `launch`, `url`, … | failed Nodes      | see `reportFailure` in `packages/nodes/apply-outcome.ts`                                       |
| `user.id`                                                             | HTTP errors       | the signed-in user's id, without email, name or IP                                             |
| `request`                                                             | HTTP errors       | method, URL without its query string, `user-agent`, `content-type`, `content-length`           |

## Request and user data

The SDK attaches the whole request to an event, with token headers, cookies and
the body, which may hold a password, and the name and email of `req.user`.
`limitEvent` (`app/sentry/limit-event.ts`) keeps only the fields above. To send another
field, add it there, and only if it can never hold a secret or what a user
typed. The breadcrumbs of outgoing requests lose their query string in
`limitBreadcrumb`, as some services take a token there.
