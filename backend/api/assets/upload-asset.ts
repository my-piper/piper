import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import * as storage from "app/storage";
import { validate } from "class-validator";
import { mapTo, toInstance, toPlain } from "core-kit/packages/transform";
import { DataError } from "core-kit/types/errors";
import { Request, Response } from "express";
import { Asset } from "models/asset";
import { User } from "models/user";
import multer, { memoryStorage } from "multer";
import "reflect-metadata";
import { ulid } from "ulid";
import { checkLogged, handle, isAdmin } from "utils/http";
import { getMetadata } from "utils/metadata";
import { sid } from "utils/string";
import { UploadAsset } from "./models/upload-asset";

api.post(
  "/api/assets",
  handle(({ currentUser }) => async (req: Request, res: Response) => {
    checkLogged(currentUser);

    const m = multer({ storage: memoryStorage() });
    const upload = m.single("file");

    await new Promise<void>((done, reject) => {
      upload(req, res, (error) => {
        if (error) {
          reject(new DataError("Can't upload file"));
        }
        done();
      });
    });
    const { body, file } = req;

    const request = toInstance(body, UploadAsset);
    await validate(request);

    const { project, folder } = request;

    if (!file) {
      throw new DataError("Can't upload file");
    }

    const { mimetype: mimeType, buffer } = file;

    const { type, format, width, height, data } = await getMetadata(
      mimeType,
      buffer
    );

    const _id = sid();
    const fileName = [
      ...(folder ? [folder] : []),
      isAdmin(currentUser)
        ? file.originalname || [_id, format].join(".")
        : [_id, format].join("."),
    ].join("_");

    const now = new Date();
    const asset = mapTo(
      {
        _id,
        createdAt: now,
        createdBy: (() => {
          const { _id } = currentUser;
          return new User({ _id });
        })(),
        type,
        project,
        folder,
        format,
        width,
        height,
        url: await storage.asset(data, fileName),
        cursor: ulid(),
      },
      Asset
    );
    const plain = toPlain(asset);
    await mongo.assets.insertOne(asset as { _id: string });
    return plain;
  })
);
