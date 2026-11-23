import multer from "multer";
import multerS3 from "multer-s3";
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

const upload = multer({
    storage: storage,
    limits: {
        fileSize: 50 * 1024 * 1024, // 50MB limit
    },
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

export default upload;
