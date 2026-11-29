import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import { toPlain } from "core-kit/packages/transform";
import { Team } from "models/team";
import { User } from "models/user";
import {
  cleanTeamMembers,
  cleanTeamName,
  teamNameConflict,
} from "packages/teams/teams";
import { checkAdmin, handle } from "utils/http";
import { sid } from "utils/string";

api.post(
  "/api/teams",
  handle(({ currentUser }) => async ({ body }) => {
    checkAdmin(currentUser);

    const team = new Team({
      _id: sid(),
      name: cleanTeamName(body?.name),
      members: await cleanTeamMembers(body?.members ?? []),
      createdAt: new Date(),
      createdBy: new User({ _id: currentUser._id }),
    });
    const plain = toPlain(team);
    try {
      await mongo.teams.insertOne(plain as { _id: string });
    } catch (e) {
      throw teamNameConflict(e);
    }

    return plain;
  })
);
