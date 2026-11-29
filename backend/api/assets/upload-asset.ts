import api from "app/api";
import { validate } from "class-validator";
import { toInstance, toPlain } from "core-kit/packages/transform";
import { DataError } from "core-kit/types/errors";
import { Request, Response } from "express";
import multer, { memoryStorage } from "multer";
import { uploadAsset } from "packages/assets/upload-asset";
import "reflect-metadata";
import { checkLogged, handle } from "utils/http";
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

    const { mimetype: mimeType, buffer, originalname: originalName } = file;
    const asset = await uploadAsset(currentUser, {
      buffer,
      mimeType,
      originalName,
      project,
      folder,
    });
    return toPlain(asset);
  })
);
