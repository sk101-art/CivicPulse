import type { ErrorEvent } from "@sentry/nextjs";

/**
 * Strips request bodies, cookies, and sensitive auth/job headers before sending to Sentry.
 */
export function scrubSentryEvent<T extends ErrorEvent>(event: T): T {
  if (event.request) {
    delete event.request.data;
    delete event.request.cookies;
    if (event.request.headers) {
      const headers = { ...event.request.headers };
      delete headers.authorization;
      delete headers.Authorization;
      delete headers.cookie;
      delete headers.Cookie;
      delete headers["x-job-secret"];
      delete headers["X-Job-Secret"];
      event.request.headers = headers;
    }
  }
  return event;
}
