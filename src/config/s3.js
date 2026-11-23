import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import dotenv from "dotenv";

dotenv.config();

const s3Client = new S3Client({
    region: process.env.AWS_REGION,
    credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    },
});

/**
 * Extracts S3 key from full S3 URL or relative key
 * e.g., "https://domaara-real-estate.s3.ap-south-1.amazonaws.com/tenants/123-doc.pdf" -> "tenants/123-doc.pdf"
 */
export const extractS3Key = (urlOrKey) => {
    if (!urlOrKey) return null;
    const str = urlOrKey.toString().trim();
    if (!str.startsWith("http://") && !str.startsWith("https://")) {
        // It's already a relative path or key
        return str.startsWith("/") ? str.substring(1) : str;
    }

    try {
        const parsed = new URL(str);
        // pathname starts with '/', e.g. '/tenants/...'
        const pathname = parsed.pathname;
        return pathname.startsWith("/") ? pathname.substring(1) : pathname;
    } catch {
        return str;
    }
};

/**
 * Generates a pre-signed download/view URL for an S3 object
 * Valid for expiresInSeconds (defaults to 1 hour / 3600 seconds)
 */
export const getPresignedFileUrl = async (urlOrKey, expiresInSeconds = 3600) => {
    if (!urlOrKey) return urlOrKey;

    const key = extractS3Key(urlOrKey);
    if (!key) return urlOrKey;

    // If it's a local filesystem upload, return as is
    if (key.startsWith("uploads/")) {
        return urlOrKey;
    }

    try {
        const command = new GetObjectCommand({
            Bucket: process.env.AWS_S3_BUCKET_NAME,
            Key: key,
        });

        const signedUrl = await getSignedUrl(s3Client, command, {
            expiresIn: expiresInSeconds,
        });
        return signedUrl;
    } catch (err) {
        console.error("Error generating presigned URL for key:", key, err);
        return urlOrKey;
    }
};

/**
 * Resolves an array of file URLs/keys into presigned URLs
 */
export const getPresignedFileUrls = async (urlsOrKeys, expiresInSeconds = 3600) => {
    if (!urlsOrKeys || !Array.isArray(urlsOrKeys)) return [];
    return Promise.all(urlsOrKeys.map((item) => getPresignedFileUrl(item, expiresInSeconds)));
};

export default s3Client;
