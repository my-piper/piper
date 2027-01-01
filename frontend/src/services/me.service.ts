import { Injectable, computed, signal, inject } from "@angular/core";
import { map } from "rxjs";
import { USER_KEY } from "src/consts/core";
import { AppConfig } from "src/models/app-config";
import { User, UserRole } from "src/models/user";
import { toInstance, toPlain } from "src/utils/models";
import { HttpService } from "./http.service";
import { LiveService } from "./live.service";
import { USER_ROOM } from "src/consts/rooms";

@Injectable({ providedIn: "root" })
export class MeManager {
  private readonly config = inject(AppConfig);
  private readonly live = inject(LiveService);
  private readonly http = inject(HttpService);

  subscriptions: { user: () => void; room: string | null } = {
    user: null,
    room: null,
  };

  private readonly store = signal<User | null>(
    (() => {
      const json = localStorage.getItem(USER_KEY);
      return json ? toInstance(JSON.parse(json), User) : null;
    })(),
  );

  /**
   * The signed-in user, for views and `computed`; `toObservable(current)`
   * where a stream is needed.
   */
  readonly current = this.store.asReadonly();

  /** Whether the signed-in user is an admin. */
  readonly admin = computed(
    () => !!this.current()?.roles?.includes(UserRole.admin),
  );

  private setUser(user: User | null) {
    this.store.set(user);

    if (user) {
      localStorage.setItem(USER_KEY, JSON.stringify(toPlain(user)));
      this.subscribe();
    } else {
      localStorage.removeItem(USER_KEY);
      this.unsubscribe();
    }
  }

  constructor() {
    this.config.authorizationChanges.subscribe((authorization) => {
      if (authorization) {
        // A fresh sign-in carries its user: pages opened right away (the
        // login's returnUrl, #476) must not wait for /me to know who it is.
        const { user } = authorization;
        if (user && this.current()?._id !== user._id) {
          this.setUser(user);
        }
        this.loadUser();
      } else {
        this.setUser(null);
      }
    });
  }

  private subscribe() {
    const { _id } = this.current();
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
      .pipe(map((json) => toInstance(json as object, User)))
      .subscribe((user) => this.setUser(user));
  }
}
