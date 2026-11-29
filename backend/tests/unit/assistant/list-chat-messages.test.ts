import { NotFoundError } from "core-kit/types/errors";
import { toPlain } from "core-kit/packages/transform";
import { User } from "models/user";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  projects: { findOne: vi.fn() },
  teams: { findOne: vi.fn() },
  chatMessages: { find: vi.fn() },
  chatMessagesCursor: { sort: vi.fn(), toArray: vi.fn() },
}));

vi.mock("app/mongo", () => ({
  default: {
    projects: doubles.projects,
    teams: doubles.teams,
    chatMessages: doubles.chatMessages,
  },
}));

const { listChatMessages } = await import(
  "packages/assistant/list-chat-messages"
);

const OWNER = new User({ _id: "owner-user" });
const ANSWER = {
  _id: "message-1",
  project: "project-1",
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  from: "assistant",
  message: "Added a node",
  changes: [
    { action: "add_node", data: { id: "echo", json: { _id: "echo" } } },
  ],
};

beforeEach(() => {
  doubles.projects.findOne.mockResolvedValue({
    _id: "project-1",
    createdBy: { _id: "owner-user" },
  });
  doubles.teams.findOne.mockResolvedValue(null);
  doubles.chatMessages.find.mockReturnValue(doubles.chatMessagesCursor);
  doubles.chatMessagesCursor.sort.mockReturnValue(doubles.chatMessagesCursor);
  doubles.chatMessagesCursor.toArray.mockResolvedValue([ANSWER]);
});

describe("listing the assistant chat", () => {
  it("lists the messages as stored, without completions", async () => {
    const messages = await listChatMessages(OWNER, "project-1");

    expect(toPlain(messages)).toEqual([
      { ...ANSWER, createdAt: ANSWER.createdAt },
    ]);
    expect(doubles.chatMessages.find).toHaveBeenCalledWith(
      { project: "project-1" },
      expect.anything()
    );
  });

  it("hides the chat of a Project the user may not view", async () => {
    const other = new User({ _id: "other-user" });

    const listing = listChatMessages(other, "project-1");

    await expect(listing).rejects.toBeInstanceOf(NotFoundError);
    expect(doubles.chatMessages.find).not.toHaveBeenCalled();
  });
});
