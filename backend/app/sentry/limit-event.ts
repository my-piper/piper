import type { Breadcrumb, ErrorEvent } from "@sentry/node";
import omit from "lodash/omit";
import pick from "lodash/pick";

const SENT_HEADERS = ["user-agent", "content-type", "content-length"];

/**
 * Keeps only the user's id and the listed request fields of an event. The SDK
 * adds the whole request and the name and email of `req.user`: the headers
 * hold tokens and the body may hold a password, so what isn't listed here is
 * never sent.
 */
export function limitEvent(event: ErrorEvent): ErrorEvent {
  const { request, user, ...rest } = event;
  const limited: ErrorEvent = rest;
  if (user?.id !== undefined) {
    limited.user = { id: user.id };
  }
  if (request) {
    const { method, url, headers } = request;
    limited.request = {
      method,
      url: url?.split(/[?#]/)[0],
      headers: pick(headers, SENT_HEADERS),
    };
  }
  return limited;
}

/**
 * Drops the query of an outgoing request's URL, where a service may take its
 * token. The SDK keeps it apart from the URL.
 */
export function limitBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb {
  const { data } = breadcrumb;
  return data
    ? { ...breadcrumb, data: omit(data, ["http.query", "http.fragment"]) }
    : breadcrumb;
}
