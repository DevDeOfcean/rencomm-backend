import multer from "multer";
import multerS3 from "multer-s3";
import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import s3Client from "../config/s3.js";
import dotenv from "dotenv";

dotenv.config();

import fs from "fs";
import path from "path";

const storage = multerS3({
    s3: s3Client,
    bucket: process.env.AWS_S3_BUCKET_NAME,
    contentType: multerS3.AUTO_CONTENT_TYPE,
    metadata: function (req, file, cb) {
        cb(null, { fieldName: file.fieldname });
    },
    key: function (req, file, cb) {
        const folder = req.baseUrl.includes("tenants") ? "tenants" : "general";
        const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
        const cleanFileName = file.originalname.replace(/[^a-zA-Z0-9.]/g, "_");
        cb(null, `${folder}/${uniqueSuffix}-${cleanFileName}`);
    }
});

const uploadOptions = {
    storage: storage,
    limits: {
        fileSize: 50 * 1024 * 1024,
    },
};

const maxImageBytes = 10 * 1024 * 1024;
const maxVideoBytes = 100 * 1024 * 1024;
const mediaUploadOptions = {
    ...uploadOptions,
    limits: { fileSize: maxVideoBytes },
};

const upload = multer({
    ...uploadOptions,
    fileFilter: (req, file, cb) => {
        console.log("🔍 S3 Multer Filter:", file.originalname, file.mimetype);
        if (
            file.mimetype.startsWith("image/") ||
            file.mimetype === "application/pdf"
        ) {
            cb(null, true);
        } else {
            cb(new Error("⚠️ Only images and PDFs are allowed"), false);
        }
    },
});

const propertyMediaUploader = multer({
    ...mediaUploadOptions,
    fileFilter: (req, file, cb) => {
        if (
            file.mimetype.startsWith("image/") ||
            file.mimetype.startsWith("video/")
        ) {
            cb(null, true);
        } else {
            cb(new Error("Only images and videos are allowed for property media"), false);
        }
    },
});

const repairMediaUploader = multer({
    ...mediaUploadOptions,
    fileFilter: (req, file, cb) => {
        if (
            file.mimetype.startsWith("image/") ||
            file.mimetype.startsWith("video/") ||
            file.mimetype === "application/pdf"
        ) {
            cb(null, true);
        } else {
            cb(new Error("Only images, videos, and PDFs are allowed for repair media"), false);
        }
    },
});

const createMediaUploadHandler = (uploader, fieldName, maxCount) => {
    const parseFiles = uploader.array(fieldName, maxCount);

    return (req, res, next) => {
        parseFiles(req, res, async (error) => {
            if (error) {
                if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
                    return res.status(413).json({
                        success: false,
                        message: "Videos must be 100 MB or smaller.",
                    });
                }
                return next(error);
            }

            const rawInlineMedia = req.body?.[fieldName];
            let inlineMedia = Array.isArray(rawInlineMedia)
                ? rawInlineMedia
                : rawInlineMedia
                    ? [rawInlineMedia]
                    : [];
            if (inlineMedia.length === 1 && typeof inlineMedia[0] === "string") {
                try {
                    const parsed = JSON.parse(inlineMedia[0]);
                    if (Array.isArray(parsed)) inlineMedia = parsed;
                } catch {
                    // A single data URL or existing media URL is valid input.
                }
            }

            const oversizedInlineMedia = inlineMedia.some((item) => {
                if (typeof item !== "string") return false;
                const match = item.match(/^data:(image|video)\/[^;]+;base64,(.+)$/s);
                if (!match) return false;
                const sizeBytes = Buffer.from(match[2], "base64").length;
                const maxBytes =
                    match[1] === "video" ? maxVideoBytes : maxImageBytes;
                return sizeBytes > maxBytes;
            });
            if (oversizedInlineMedia) {
                return res.status(413).json({
                    success: false,
                    message: "Inline images must be 10 MB or smaller; videos must be 100 MB or smaller.",
                });
            }

            const oversizedFiles = (req.files || []).filter((file) => {
                const maxBytes = file.mimetype.startsWith("video/")
                    ? maxVideoBytes
                    : maxImageBytes;
                return file.size > maxBytes;
            });

            if (oversizedFiles.length === 0) return next();

            for (const file of oversizedFiles) {
                if (!file.key) continue;
                try {
                    await s3Client.send(
                        new DeleteObjectCommand({
                            Bucket: process.env.AWS_S3_BUCKET_NAME,
                            Key: file.key,
                        }),
                    );
                } catch (cleanupError) {
                    console.error(
                        `Failed to remove oversized uploaded file ${file.key}:`,
                        cleanupError,
                    );
                }
            }

            const hasOversizedVideo = oversizedFiles.some((file) =>
                file.mimetype.startsWith("video/"),
            );
            const hasOversizedImage = oversizedFiles.some((file) =>
                file.mimetype.startsWith("image/"),
            );
            const limits = [
                ...(hasOversizedImage ? ["Images must be 10 MB or smaller."] : []),
                ...(hasOversizedVideo ? ["Videos must be 100 MB or smaller."] : []),
            ];
            return res.status(413).json({
                success: false,
                message: limits.join(" "),
            });
        });
    };
};

export const propertyMediaUpload = createMediaUploadHandler(
    propertyMediaUploader,
    "images",
    5,
);

export const repairMediaUpload = (fieldName) =>
    createMediaUploadHandler(repairMediaUploader, fieldName, 5);

export default upload;
