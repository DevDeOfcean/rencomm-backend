import { PrismaClient } from "@prisma/client";

const prismaBase = new PrismaClient();

const prisma = prismaBase.$extends({
  query: {
    $allModels: {
      async create({ model, args, query }) {
        const now = new Date().toISOString().split(".")[0] + "Z";
        if (args.data) {
          args.data = { ...args.data, createdAt: now, updatedAt: now };
          if (model === "User" && !args.data.joinDate) {
            args.data.joinDate = now;
          }
        }
        return query(args);
      },
      async createMany({ model, args, query }) {
        const now = new Date().toISOString().split(".")[0] + "Z";
        if (args.data) {
          if (Array.isArray(args.data)) {
            args.data = args.data.map((item) => ({
              ...item,
              createdAt: now,
              updatedAt: now,
              joinDate:
                model === "User" && !item.joinDate ? now : item.joinDate,
            }));
          } else {
            args.data = { ...args.data, createdAt: now, updatedAt: now };
            if (model === "User" && !args.data.joinDate) {
              args.data.joinDate = now;
            }
          }
        }
        return query(args);
      },
      async update({ args, query }) {
        const now = new Date().toISOString().split(".")[0] + "Z";
        if (args.data) {
          args.data = { ...args.data, updatedAt: now };
        }
        return query(args);
      },
      async updateMany({ args, query }) {
        const now = new Date().toISOString().split(".")[0] + "Z";
        if (args.data) {
          args.data = { ...args.data, updatedAt: now };
        }
        return query(args);
      },
      async upsert({ model, args, query }) {
        const now = new Date().toISOString().split(".")[0] + "Z";
        if (args.create) {
          args.create = { ...args.create, createdAt: now, updatedAt: now };
          if (model === "User" && !args.create.joinDate) {
            args.create.joinDate = now;
          }
        }
        if (args.update) {
          args.update = { ...args.update, updatedAt: now };
        }
        return query(args);
      },
    },
  },
});

const connectDB = async () => {
  try {
    await prismaBase.$connect();
    console.log("✅ PostgreSQL Connected via Prisma");
  } catch (error) {
    console.error(`❌ Error connecting to PostgreSQL: ${error.message}`);
    process.exit(1);
  }
};

export { prisma };
export default connectDB;
