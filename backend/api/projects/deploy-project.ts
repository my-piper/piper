import api from "app/api";
import mongo from "app/mongo";
import { DEPLOY } from "consts/redis";
import redis from "core-kit/packages/redis";
import { toInstance, toPlain, validate } from "core-kit/packages/transform";
import { DataError } from "core-kit/types/errors";
import { Deploy } from "models/deploy";
import { DeployConfig } from "models/deploy-config";
import { Project } from "models/project";
import { MongoServerError } from "mongodb";
import "reflect-metadata";
import { loadProject, ownsPrefix, storedDeploy } from "packages/access";
import { ConflictError } from "types/errors";
import { handle } from "utils/http";

api.post(
  "/api/projects/:_id/deploy",
  handle(({ currentUser }) => async ({ params: { _id }, body }) => {
    // the owner, the members of its Team and admins may deploy it (ADR 0012)
    const project = await loadProject(currentUser, _id, "deploy", {
      _id: 1,
      title: 1,
      pipeline: 1,
      launchRequest: 1,
      environment: 1,
    });

    const { pipeline, launchRequest, environment } = project;

    const config = toInstance(body, DeployConfig);
    await validate(config);
    const { prefix, slug, scope } = config;

    if (!ownsPrefix(currentUser, prefix)) {
      throw new DataError("You can't deploy this project in this prefix");
    }

    const deploy = new Deploy({
      deployedAt: new Date(),
      prefix,
      slug,
      scope,
      pipeline,
      launchRequest,
      environment,
      project: (() => {
        const { _id, title } = project;
        return new Project({ _id, title });
      })(),
    });

    const plain = toPlain(deploy);
    // matched by its own prefix and slug too: the joined `_id` of another
    // address (prefix "a", slug "b_c" and slug "a_b_c") is taken, not replaced
    try {
      await mongo.deploys.updateOne(
        storedDeploy({ prefix, slug }),
        { $set: plain as { _id: string } },
        { upsert: true }
      );
    } catch (e) {
      throw e instanceof MongoServerError && e.code === 11000
        ? new ConflictError("This Deploy address is taken")
        : e;
    }
    await redis.set(DEPLOY(slug, prefix), JSON.stringify(plain));

    await mongo.projects.updateOne(
      { _id },
      {
        $set: {
          deploy: toPlain(
            new Deploy({
              prefix,
              slug,
            })
          ),
        },
      }
    );

    return null;
  })
);
