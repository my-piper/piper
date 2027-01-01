import { TestBed } from "@angular/core/testing";
import { of, Subject } from "rxjs";
import { DisplayError } from "src/models/errors";
import {
  CursorPager,
  CursorPagerOptions,
  readAllPages,
} from "src/utils/cursor-pager";

interface Item {
  id: string;
  cursor?: string;
}

interface Call {
  cursor: string | undefined;
  limit: number;
  answer: Subject<Item[]>;
}

const LIMIT = 3;

/** `count` items named after `prefix`, each with its ID as cursor. */
function items(prefix: string, count: number): Item[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `${prefix}${i}`,
    cursor: `${prefix}${i}`,
  }));
}

/** A pager over a fetch that records each call and answers when told to. */
function setup(options: Partial<CursorPagerOptions<Item>> = {}) {
  const calls: Call[] = [];
  const pager = TestBed.runInInjectionContext(
    () =>
      new CursorPager<Item>({
        limit: LIMIT,
        fetch: (cursor, limit) => {
          const answer = new Subject<Item[]>();
          calls.push({ cursor, limit, answer });
          return answer;
        },
        ...options,
      }),
  );
  const answer = (page: Item[], call = calls.at(-1)) => {
    call.answer.next(page);
    call.answer.complete();
  };
  const ids = () => pager.items().map(({ id }) => id);

  return { pager, calls, answer, ids };
}

describe("CursorPager", () => {
  it("reads the first page with its limit and no cursor", () => {
    const { pager, calls, answer, ids } = setup();

    pager.reload();
    const loadingMeanwhile = pager.loading();
    answer(items("a", LIMIT));

    expect(calls.map(({ cursor, limit }) => ({ cursor, limit }))).toEqual([
      { cursor: undefined, limit: LIMIT },
    ]);
    expect(loadingMeanwhile).toBe(true);
    expect(pager.loading()).toBe(false);
    expect(pager.more()).toBe(true);
    expect(pager.canLoadMore()).toBe(true);
    expect(ids()).toEqual(["a0", "a1", "a2"]);
  });

  it("appends the page after the last item's cursor", () => {
    const { pager, calls, answer, ids } = setup();
    pager.reload();
    answer(items("a", LIMIT));

    pager.loadMore();
    answer(items("b", LIMIT));

    expect(calls[1].cursor).toBe("a2");
    expect(calls[1].limit).toBe(LIMIT);
    expect(ids()).toEqual(["a0", "a1", "a2", "b0", "b1", "b2"]);
  });

  it("ends on a page shorter than the limit", () => {
    const { pager, calls, answer, ids } = setup();
    pager.reload();
    answer(items("a", LIMIT));
    pager.loadMore();

    answer(items("b", LIMIT - 1));
    pager.loadMore();

    expect(pager.more()).toBe(false);
    expect(pager.canLoadMore()).toBe(false);
    expect(calls.length).toBe(2);
    expect(ids()).toEqual(["a0", "a1", "a2", "b0", "b1"]);
  });

  it("ends on a first page shorter than the limit", () => {
    const { pager, calls, answer } = setup();
    pager.reload();

    answer(items("a", 1));
    pager.loadMore();

    expect(pager.more()).toBe(false);
    expect(calls.length).toBe(1);
  });

  it("spends one more request on a list that is an exact multiple of the limit", () => {
    const { pager, calls, answer, ids } = setup();
    pager.reload();
    answer(items("a", LIMIT));
    const offeredAfterFull = pager.more();

    pager.loadMore();
    answer([]);
    pager.loadMore();

    expect(offeredAfterFull).toBe(true);
    expect(pager.more()).toBe(false);
    expect(calls.length).toBe(2);
    expect(ids()).toEqual(["a0", "a1", "a2"]);
  });

  it("reads no page after a last item without a cursor", () => {
    const { pager, calls, answer } = setup();
    pager.reload();
    answer([
      { id: "a0", cursor: "a0" },
      { id: "a1", cursor: "a1" },
      { id: "a2" },
    ]);

    pager.loadMore();

    expect(pager.more()).toBe(true);
    expect(pager.loading()).toBe(false);
    expect(calls.length).toBe(1);
  });

  it("reads an item's cursor the way it is told to", () => {
    const { pager, calls, answer } = setup({ cursorOf: ({ id }) => `#${id}` });
    pager.reload();
    answer([{ id: "a0" }, { id: "a1" }, { id: "a2" }]);

    pager.loadMore();

    expect(calls[1].cursor).toBe("#a2");
  });

  it("reads one page at a time", () => {
    const { pager, calls, answer, ids } = setup();
    pager.reload();
    pager.loadMore();
    answer(items("a", LIMIT));

    pager.loadMore();
    pager.loadMore();
    const offeredMeanwhile = pager.canLoadMore();
    answer(items("b", LIMIT));

    expect(calls.length).toBe(2);
    expect(offeredMeanwhile).toBe(false);
    expect(ids()).toEqual(["a0", "a1", "a2", "b0", "b1", "b2"]);
  });

  it("drops a pending page on reload and replaces the list", () => {
    const { pager, calls, answer, ids } = setup();
    pager.reload();
    answer(items("a", LIMIT));
    pager.loadMore();
    const [, pending] = calls;

    pager.reload();
    const dropped = !pending.answer.observed;
    pending.answer.next(items("b", LIMIT));
    const loadingMeanwhile = pager.loading();
    answer(items("c", 1));

    expect(dropped).toBe(true);
    expect(loadingMeanwhile).toBe(true);
    expect(calls[2].cursor).toBeUndefined();
    expect(pager.loading()).toBe(false);
    expect(pager.more()).toBe(false);
    expect(ids()).toEqual(["c0"]);
  });

  it("tells a failed load apart and keeps what it has", () => {
    const errors: DisplayError[] = [];
    const { pager, calls, answer, ids } = setup({
      onError: (error) => errors.push(error),
    });
    const failure = new Error("down");
    pager.reload();
    answer(items("a", LIMIT));

    pager.loadMore();
    calls[1].answer.error(failure);

    expect(pager.failed()).toBe(true);
    expect(pager.loading()).toBe(false);
    expect(pager.more()).toBe(true);
    expect(errors).toEqual([failure]);
    expect(ids()).toEqual(["a0", "a1", "a2"]);
  });

  it("forgets a failure once a load succeeds", () => {
    const { pager, calls, answer } = setup();
    pager.reload();
    calls[0].answer.error(new Error("down"));
    const failedFirst = pager.failed();

    pager.reload();
    answer([]);

    expect(failedFirst).toBe(true);
    expect(pager.failed()).toBe(false);
  });

  it("stops loading when a request ends without an answer", () => {
    const { pager, calls } = setup();
    pager.reload();

    calls[0].answer.complete();

    expect(pager.loading()).toBe(false);
    expect(pager.failed()).toBe(false);
    expect(pager.items()).toEqual([]);
  });

  it("hands each page to its owner once the page is in the list", () => {
    const seen: { page: string[]; listed: number }[] = [];
    const { pager, answer } = setup({
      onPage: (page) =>
        seen.push({
          page: page.map(({ id }) => id),
          listed: pager.items().length,
        }),
    });
    pager.reload();
    answer(items("a", LIMIT));

    pager.loadMore();
    answer(items("b", 1));

    expect(seen).toEqual([
      { page: ["a0", "a1", "a2"], listed: 3 },
      { page: ["b0"], listed: 4 },
    ]);
  });

  it("keeps the owner's changes and pages on from the item that is last", () => {
    const { pager, calls, answer, ids } = setup();
    pager.reload();
    answer(items("a", LIMIT));

    pager.items.update((loaded) => [
      { id: "new" },
      ...loaded.filter(({ id }) => id !== "a2"),
    ]);
    pager.loadMore();
    answer(items("b", 1));

    expect(calls[1].cursor).toBe("a1");
    expect(ids()).toEqual(["new", "a0", "a1", "b0"]);
  });

  it("drops a pending request when its owner is destroyed", () => {
    const { pager, calls } = setup();
    pager.reload();

    TestBed.resetTestingModule();

    expect(calls[0].answer.observed).toBe(false);
  });
});

describe("readAllPages", () => {
  it.each([
    { pages: [0], cursors: [undefined] },
    { pages: [2], cursors: [undefined] },
    { pages: [LIMIT, 1], cursors: [undefined, "0_2"] },
    { pages: [LIMIT, LIMIT, 0], cursors: [undefined, "0_2", "1_2"] },
  ])("reads pages of $pages and stops", ({ pages, cursors }) => {
    const asked: (string | undefined)[] = [];
    const answers: Item[][] = [];

    readAllPages<Item>({
      limit: LIMIT,
      fetch: (cursor) => {
        const page = asked.push(cursor) - 1;
        return of(items(`${page}_`, pages[page]));
      },
    }).subscribe((all) => answers.push(all));

    expect(asked).toEqual(cursors);
    expect(answers.map((all) => all.length)).toEqual([
      pages.reduce((sum, count) => sum + count, 0),
    ]);
  });
});
