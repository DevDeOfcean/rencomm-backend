const countryPrefixes = ["974", "971", "966", "968", "973", "965", "91", "1"];

export const normalizePhoneNumber = (phoneInput) => {
  let digits = String(phoneInput || "").replace(/\D/g, "");
  for (const prefix of countryPrefixes) {
    if (digits.startsWith(prefix) && digits.length > prefix.length + 5) {
      digits = digits.slice(prefix.length);
      break;
    }
  }
  return digits;
};

export const phoneNumbersMatch = (first, second) => {
  const firstNormalized = normalizePhoneNumber(first);
  const secondNormalized = normalizePhoneNumber(second);
  return (
    firstNormalized.length >= 7 &&
    secondNormalized.length >= 7 &&
    firstNormalized === secondNormalized
  );
};
