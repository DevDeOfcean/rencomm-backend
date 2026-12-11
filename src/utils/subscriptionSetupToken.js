import jwt from "jsonwebtoken";

const TOKEN_PURPOSE = "property-admin-subscription-setup";

export const createSubscriptionSetupToken = (userId) =>
  jwt.sign(
    { sub: userId, purpose: TOKEN_PURPOSE },
    process.env.JWT_SECRET,
    { expiresIn: "30d" },
  );

export const verifySubscriptionSetupToken = (token) => {
  const decoded = jwt.verify(token, process.env.JWT_SECRET);
  if (
    typeof decoded !== "object" ||
    decoded.purpose !== TOKEN_PURPOSE ||
    typeof decoded.sub !== "string"
  ) {
    throw new Error("Invalid subscription setup token.");
  }
  return decoded.sub;
};
