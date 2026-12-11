import {
  HttpClient,
  HttpErrorResponse,
  HttpParameterCodec,
  HttpParams,
  HttpResponse,
} from "@angular/common/http";
import { Location } from "@angular/common";
import { Injectable, inject } from "@angular/core";
import { Router } from "@angular/router";
import { plainToInstance } from "class-transformer";
import {
  catchError,
  EMPTY,
  from,
  map,
  Observable,
  pipe,
  switchMap,
  throwError,
} from "rxjs";
import { BACKEND_API } from "src/consts/core";
import { AppConfig } from "src/models/app-config";
import {
  ClientClosedRequestError,
  ConflictError,
  ForbiddenError,
  DataError,
  InternalError,
  NetworkError,
  NotFoundError,
  RequestTooLargeError,
  TooManyRequestsError,
} from "src/models/errors";
import { isAuthPage, loginUrlTree } from "src/utils/login-redirect";

const USER_TOKEN_HEADER = "user-token";

/** A file the backend answered as an attachment. */
export type DownloadedFile = { blob: Blob; fileName: string | null };

/**
 * The file name of a `Content-Disposition: attachment` header: the UTF-8
 * `filename*` when there is one, else the plain `filename`.
 */
export function attachmentFileName(header: string | null): string | null {
  if (!header) {
    return null;
  }
  const encoded = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
  if (encoded) {
    try {
      return decodeURIComponent(encoded[1].trim());
    } catch {
      // a malformed escape: fall back to the plain name
    }
  }
  const plain =
    /filename\s*=\s*"((?:[^"\\]|\\.)*)"|filename\s*=\s*([^;]+)/i.exec(header);
  if (!plain) {
    return null;
  }
  return plain[1] !== undefined
    ? plain[1].replace(/\\(.)/g, "$1")
    : plain[2].trim();
}

/**
 * A failed download carries its error body as a Blob: read it as the JSON
 * or text other requests get, so the same errors come out of it.
 */
function readBlobError(httpError: unknown): Observable<never> {
  if (
    !(httpError instanceof HttpErrorResponse) ||
    !(httpError.error instanceof Blob)
  ) {
    return throwError(() => httpError);
  }
  return from(httpError.error.text()).pipe(
    switchMap((text) => {
      let error: unknown = text;
      try {
        error = JSON.parse(text);
      } catch {
        // a plain-text message
      }
      return throwError(
        () =>
          new HttpErrorResponse({
            error,
            headers: httpError.headers,
            status: httpError.status,
            url: httpError.url ?? undefined,
          }),
      );
    }),
  );
}

type BodyType = string | object | object[];

/**
 * Percent-encodes query keys and values fully. Angular's default codec leaves
 * `;`, `=`, `+`, `,` and others raw, and a raw `;` in a Localized Text value
 * (`en=…;ru=…`) does not reach the backend intact (#528).
 */
export class StrictQueryCodec implements HttpParameterCodec {
  encodeKey(key: string): string {
    return encodeURIComponent(key);
  }

  encodeValue(value: string): string {
    return encodeURIComponent(value);
  }

  decodeKey(key: string): string {
    return decodeURIComponent(key);
  }

  decodeValue(value: string): string {
    return decodeURIComponent(value);
  }
}

const QUERY_CODEC = new StrictQueryCodec();

interface HttpOptions {
  headers?: { [key: string]: string };
  withCredentials?: boolean;
  responseType?: "json" | "text";
  params?: {
    [key: string]: number | string | readonly string[];
  };
}

function getRequestUrl(path: string) {
  return /^http/.test(path) ? path : [BACKEND_API, path].join("/");
}

@Injectable({ providedIn: "root" })
export class HttpService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(AppConfig);
  private readonly router = inject(Router);
  private readonly location = inject(Location);

  private processError({ status, error }: HttpErrorResponse): Error {
    const group = Math.floor(status / 100);
    switch (group) {
      case 0:
        return new NetworkError();
      case 4:
        if (status == 400) {
          const err =
            typeof error === "object"
              ? plainToInstance(DataError, error as object)
              : new DataError(error);
          return err;
        } else if (status == 403) {
          return new ForbiddenError(error);
        } else if (status == 404) {
          return new NotFoundError(error);
        } else if (status == 409) {
          return new ConflictError(error);
        } else if (status == 413) {
          return new RequestTooLargeError(error);
        } else if (status == 429) {
          return new TooManyRequestsError(error);
        } else if (status == 499) {
          return new ClientClosedRequestError();
        }
        break;
      case 5:
        if (status == 500) {
          return new InternalError(error);
        } else {
          return new InternalError(
            "SERVICE_OFFLINE|Our service temporarily unavailable",
          );
        }
    }

    return new Error(error || `HTTP error with status code ${status}`);
  }

  /**
   * The session is gone (no login, or a stale token): forget it and open the
   * login page, remembering where the user was heading. The request completes
   * without a value, so no page shows an error for it (#476).
   */
  private signOut() {
    this.config.authorization = null;
    // A page being opened, else the current one; before the first navigation
    // starts (a request at bootstrap) only the browser knows where we are.
    const navigation = this.router.currentNavigation();
    const target = navigation
      ? this.router.serializeUrl(navigation.finalUrl ?? navigation.extractedUrl)
      : this.router.navigated
        ? this.router.url
        : this.location.path();
    // Several requests fail at once: the first one already opens login.
    if (!isAuthPage(target)) {
      this.router.navigateByUrl(loginUrlTree(this.router, target));
    }
  }

  private processResponse = () =>
    pipe(
      map((resp: HttpResponse<BodyType>) => resp.body as BodyType),
      this.processErrors<BodyType>(),
    );

  private processErrors = <T>() =>
    pipe(
      catchError<T, Observable<T>>((httpError: any) => {
        if (httpError instanceof HttpErrorResponse) {
          const { status, error } = httpError;
          console.error("Process HTTP error", status, error);
          if (status == 401) {
            this.signOut();
            return EMPTY;
          }
          return throwError(() => this.processError(httpError));
        } else {
          console.error("Can't recognize error type", httpError);
          return throwError(() => httpError);
        }
      }),
    );

  get(
    path: string,
    params: { [key: string]: number | string | readonly string[] } = {},
    options?: HttpOptions,
  ): Observable<BodyType> {
    return this.http
      .get<
        HttpResponse<BodyType>
      >(getRequestUrl(path), this.getRequestOptions({ params, ...options }))
      .pipe(this.processResponse());
  }

  /** GETs a file the backend answers as an attachment, with its file name. */
  download(
    path: string,
    params: { [key: string]: number | string | readonly string[] } = {},
  ): Observable<DownloadedFile> {
    return this.http
      .get(getRequestUrl(path), {
        ...this.getRequestOptions({ params }),
        responseType: "blob",
      })
      .pipe(
        catchError(readBlobError),
        map((resp) => ({
          blob: resp.body as Blob,
          fileName: attachmentFileName(resp.headers.get("Content-Disposition")),
        })),
        this.processErrors<DownloadedFile>(),
      );
  }

  post(
    path: string,
    data: object | string | null = null,
    options?: HttpOptions,
  ): Observable<BodyType> {
    return this.http
      .post<
        HttpResponse<BodyType>
      >(getRequestUrl(path), data, this.getRequestOptions(options, data))
      .pipe(this.processResponse());
  }

  patch(
    path: string,
    data: object | FormData | string | null = null,
    options?: HttpOptions,
  ): Observable<BodyType> {
    return this.http
      .patch<
        HttpResponse<BodyType>
      >(getRequestUrl(path), data, this.getRequestOptions(options, data))
      .pipe(this.processResponse());
  }

  put(
    path: string,
    data: object | FormData | string | null = null,
    options?: HttpOptions,
  ): Observable<BodyType> {
    return this.http
      .put<
        HttpResponse<BodyType>
      >(getRequestUrl(path), data, this.getRequestOptions(options, data))
      .pipe(this.processResponse());
  }

  delete(path: string, options?: HttpOptions): Observable<BodyType> {
    return this.http
      .delete<
        HttpResponse<BodyType>
      >(getRequestUrl(path), this.getRequestOptions(options))
      .pipe(this.processResponse());
  }

  getRequestOptions(
    { params, headers, responseType }: HttpOptions = {},
    data?: string | FormData | object,
  ) {
    const options = {
      // withCredentials: true,
      observe: "response" as const,
      // TODO: think better
      responseType: responseType as "json",
      headers: {
        ...headers,
        ...(() =>
          this.config.authorization
            ? { [USER_TOKEN_HEADER]: this.config.authorization.token }
            : {})(),
        ...(data
          ? (() => {
              if (typeof data == "string") {
                return {
                  contentType: "text/plain",
                };
              }
              if (data instanceof FormData) {
                return {};
              }
              return { contentType: "application/json" };
            })()
          : {}),
      },
      ...(() => {
        return params
          ? {
              params: new HttpParams({
                fromObject: params,
                encoder: QUERY_CODEC,
              }),
            }
          : {};
      })(),
    };

    return options;
  }
}
