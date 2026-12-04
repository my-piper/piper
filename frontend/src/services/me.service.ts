import { Injectable } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { plainToInstance } from "class-transformer";
import { BehaviorSubject, map } from "rxjs";
import { USER_KEY } from "src/consts/core";
import { AppConfig } from "src/models/app-config";
import { User } from "src/models/user";
import { toPlain } from "src/utils/models";
import { HttpService } from "./http.service";
import { LiveService } from "./live.service";
import { USER_ROOM } from "src/consts/rooms";

@Injectable({ providedIn: "root" })
export class MeManager {
  subscriptions: { user: () => void; room: string | null } = {
    user: null,
    room: null,
  };

  // #699: the subject stays the store while RxJS consumers in
  // other areas (`can` pipe, environment, deploy-pipeline) subscribe to it;
  // views read `current`, which follows it synchronously.
  user$ = new BehaviorSubject<User | null>(
    (() => {
      const json = localStorage.getItem(USER_KEY);
      return json ? plainToInstance(User, JSON.parse(json)) : null;
    })(),
  );

  /** The signed-in user, for views and `computed`. */
  readonly current = toSignal(this.user$, { requireSync: true });

  private set user(user: User | null) {
    this.user$.next(user);

    if (user) {
      localStorage.setItem(USER_KEY, JSON.stringify(toPlain(user)));
      this.subscribe();
    } else {
      localStorage.removeItem(USER_KEY);
      this.unsubscribe();
    }
  }

  get user() {
    return this.user$.getValue();
  }

  constructor(
    private config: AppConfig,
    private live: LiveService,
    private http: HttpService,
  ) {
    this.config.authorization$.subscribe((authorization) => {
      if (authorization) {
        // A fresh sign-in carries its user: pages opened right away (the
        // login's returnUrl, #476) must not wait for /me to know who it is.
        const { user } = authorization;
        if (user && this.user?._id !== user._id) {
          this.user = user;
        }
        this.loadUser();
      } else {
        this.user = null;
      }
    });
  }

  private subscribe() {
    const { _id } = this.user;
    // Reloading the same user keeps its room.
    if (this.subscriptions.room === _id) {
      return;
    }
    this.unsubscribe();
    this.subscriptions.user = this.live.subscribe(USER_ROOM(_id));
    this.subscriptions.room = _id;
  }
  private unsubscribe() {
    this.subscriptions.user?.();
    this.subscriptions.user = null;
    this.subscriptions.room = null;
  }

  /** Loads the current user again, e.g. after connecting an account. */
  reload() {
    this.loadUser();
  }

  private loadUser() {
    this.http
      .get("me")
      .pipe(map((json) => plainToInstance(User, json)))
      .subscribe((user) => (this.user = user));
  }
}
