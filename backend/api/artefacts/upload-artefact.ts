import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import * as storage from "app/storage";
import { toInstance, validate } from "core-kit/packages/transform";
import { DataError } from "core-kit/types/errors";
import { Request, Response } from "express";
import multer, { memoryStorage } from "multer";
import sharp from "sharp";
import { checkLogged, handle } from "utils/http";
import { sid } from "utils/string";
import { extFromMime } from "utils/web";
import { UploadArtefactRequest } from "./model/upload-artefact-request";

api.post(
  "/api/artefacts",
  handle(({ currentUser }) => async (req: Request, res: Response) => {
    checkLogged(currentUser);

    const m = multer({ storage: memoryStorage() });
    const upload = m.single("file");

    type File = { mimetype: string; size: number; buffer: Buffer };

    const file = await new Promise<File>((done, reject) => {
      upload(req, res, (error) => {
        if (error) {
          reject(new DataError("Can't upload file"));
        }
        done(req["file"]);
      });
    });
    if (!file) {
      throw new DataError("Can't upload file");
    }

    const { mimetype: mimeType } = file;
    let { buffer } = file;

    const ext = extFromMime(mimeType);

    const request = toInstance(req.body, UploadArtefactRequest);
    await validate(request);

    const { grayscale } = request;
    if (grayscale) {
      buffer = await sharp(buffer)
        .greyscale()
        .bandbool(sharp.bool.and)
        .png()
        .toBuffer();
    }

    const fileName = [sid(), ext].join(".");
    const url = await storage.artefact(buffer, fileName);

    return {
      url,
    };
  })
);
