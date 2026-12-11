import assert from "node:assert/strict";
import test from "node:test";
import { isEnquiryOwner } from "../src/utils/enquiryAccess.js";
import { checkEnquiryDeletionPermission } from "../src/middleware/permissions.js";

const enquiry = {
  customerId: "customer-1",
  tenantId: "tenant-1",
  phone: "+10000000001",
};

const runDeletionPermission = (user) => {
  let nextCalled = false;
  let responseStatus = null;
  const response = {
    status(status) {
      responseStatus = status;
      return this;
    },
    json() {
      return this;
    },
  };
  checkEnquiryDeletionPermission(
    { user },
    response,
    () => {
      nextCalled = true;
    },
  );
  return { nextCalled, responseStatus };
};

test("customers and tenants may reach the ownership-checked cancellation handler", () => {
  assert.deepEqual(runDeletionPermission({ role: "customer" }), {
    nextCalled: true,
    responseStatus: null,
  });
  assert.deepEqual(runDeletionPermission({ role: "tenant" }), {
    nextCalled: true,
    responseStatus: null,
  });
});

test("admins still require enquiry-management permission policy", () => {
  assert.deepEqual(
    runDeletionPermission({ role: "staff", permissions: [] }),
    { nextCalled: false, responseStatus: 403 },
  );
  assert.deepEqual(
    runDeletionPermission({ role: "admin", permissions: [] }),
    { nextCalled: true, responseStatus: null },
  );
});

test("customers can cancel enquiries linked to their account", () => {
  assert.equal(
    isEnquiryOwner(enquiry, { id: "customer-1", role: "customer" }),
    true,
  );
});

test("customers can cancel legacy enquiries matched by their phone or tenant", () => {
  assert.equal(
    isEnquiryOwner(
      { ...enquiry, customerId: null },
      { id: "customer-2", role: "customer", phone: enquiry.phone },
    ),
    true,
  );
  assert.equal(
    isEnquiryOwner(
      { ...enquiry, customerId: null, phone: "other-phone" },
      { id: "customer-2", role: "customer" },
      "tenant-1",
    ),
    true,
  );
});

test("customers and tenants cannot cancel another user's enquiry", () => {
  assert.equal(
    isEnquiryOwner(
      { ...enquiry, phone: "other-phone" },
      { id: "customer-2", role: "customer", phone: "customer-phone" },
    ),
    false,
  );
  assert.equal(
    isEnquiryOwner(
      { ...enquiry, phone: "other-phone" },
      { id: "tenant-2", role: "tenant", phone: "tenant-phone" },
    ),
    false,
  );
});

test("admins do not use customer or tenant ownership checks", () => {
  assert.equal(
    isEnquiryOwner(enquiry, { id: "admin-1", role: "admin" }),
    false,
  );
});
