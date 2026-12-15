// Unit tests for placeLookup.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  lookupPlace,
  lookupNearby,
  inferBusinessSegment,
  parseOneLineAddress,
  extractOutscraperRows,
  googlePlaceToCandidate,
  nameSimilarity,
  rankNearby,
  chooseNearby,
  PlaceLookupError,
  LS_GOOGLE_KEY,
  availableProviders,
  type PlaceCandidate,
} from "./placeLookup";
import { loadOsApiKey } from "./outscraper";

vi.mock("./outscraper", () => ({ loadOsApiKey: vi.fn(() => "") }));
vi.mock("./proxyAuth", () => ({ proxyAuthHeaders: vi.fn(async () => ({ Authorization: "Bearer test-session" })) }));

const fetchMock = vi.fn();

function jsonResponse(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) };
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  localStorage.clear();
  vi.mocked(loadOsApiKey).mockReturnValue("");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Remove the Google proxy (vitest.config.ts seeds VITE_AI_RANK_URL) so the
 * provider order starts at Outscraper / Nominatim. */
function disableGoogleProxy() {
  vi.stubEnv("VITE_AI_RANK_URL", "");
  vi.stubEnv("VITE_PLACES_PROXY", "");
}

const osRow = {
  name: "Joe's Pizza",
  full_address: "123 Main St, Springfield, IL 12345, United States",
  street: "123 Main St",
  city: "Springfield",
  state: "South Carolina",
  postal_code: "12345",
  phone: "+1 555-555-0100",
  site: "https://joespizza.example",
  type: "Pizza restaurant",
  subtypes: "Pizza restaurant, Italian restaurant",
  place_id: "ChIJabc123",
  business_status: "OPERATIONAL",
  latitude: 33.69,
  longitude: -78.89,
  rating: 4.4,
  reviews: 212,
};

describe("inferBusinessSegment", () => {
  it("maps provider type strings to business segments", () => {
    expect(inferBusinessSegment("Bar")).toBe("Restaurant");
    expect(inferBusinessSegment("Italian restaurant")).toBe("Restaurant");
    expect(inferBusinessSegment("Coffee shop")).toBe("Restaurant");
    expect(inferBusinessSegment("General contractor")).toBe("Contractor / Trades");
    expect(inferBusinessSegment("Plumber")).toBe("Contractor / Trades");
    expect(inferBusinessSegment("Hair salon")).toBe("Salon / Beauty");
    expect(inferBusinessSegment("Landscaping service")).toBe("Landscaping");
    expect(inferBusinessSegment("Church")).toBe("Church");
    expect(inferBusinessSegment("Auto repair shop")).toBe("Auto Repair");
    expect(inferBusinessSegment("Gift shop")).toBe("Retail");
    expect(inferBusinessSegment("Law firm")).toBe("Professional Services");
    expect(inferBusinessSegment("Mini golf course")).toBe("Other");
    // Google snake_case types
    expect(inferBusinessSegment("beauty_salon", ["point_of_interest"])).toBe("Salon / Beauty");
    expect(inferBusinessSegment("car_repair")).toBe("Auto Repair");
  });
  it("returns null when nothing is provided", () => {
    expect(inferBusinessSegment(undefined)).toBeNull();
    expect(inferBusinessSegment("", [])).toBeNull();
  });
});

describe("parseOneLineAddress", () => {
  it("splits street, city, ST zip and drops the country", () => {
    expect(parseOneLineAddress("123 Main St, Springfield, IL 12345, United States")).toEqual({
      street: "123 Main St",
      city: "Springfield",
      state: "IL",
      zip: "12345",
    });
  });
  it("handles a multi-part street and zip+4", () => {
    expect(parseOneLineAddress("500 Ocean Blvd, Suite 4, Springfield North, IL 12347-1234")).toEqual({
      street: "500 Ocean Blvd, Suite 4",
      city: "Springfield North",
      state: "IL",
      zip: "12347-1234",
    });
  });
  it("degrades gracefully without a state segment", () => {
    expect(parseOneLineAddress("1 Elm St, Fairview")).toEqual({ street: "1 Elm St", city: "Fairview", state: "", zip: "" });
    expect(parseOneLineAddress("")).toEqual({ street: "", city: "", state: "", zip: "" });
  });
});

describe("extractOutscraperRows", () => {
  it("flattens the nested per-query array and accepts a flat array", () => {
    expect(extractOutscraperRows({ data: [[{ a: 1 }, { a: 2 }]] })).toEqual([{ a: 1 }, { a: 2 }]);
    expect(extractOutscraperRows({ data: [{ a: 1 }] })).toEqual([{ a: 1 }]);
    expect(extractOutscraperRows([{ a: 1 }])).toEqual([{ a: 1 }]);
    expect(extractOutscraperRows({ data: null })).toEqual([]);
    expect(extractOutscraperRows(null)).toEqual([]);
  });
});

describe("lookupPlace — Outscraper", () => {
  beforeEach(() => {
    disableGoogleProxy();
    vi.mocked(loadOsApiKey).mockReturnValue("os-key");
  });

  it("maps a nested data[0] response to candidates", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ data: [[osRow]] }));
    const [c] = await lookupPlace("Joe's Pizza Springfield IL");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(/^https:\/\/api\.outscraper\.cloud\/maps\/search-v3\?/);
    expect(String(url)).toContain("async=false");
    expect(String(url)).toContain("limit=3");
    expect(init.headers["X-API-KEY"]).toBe("os-key");
    expect(c).toMatchObject({
      source: "outscraper",
      name: "Joe's Pizza",
      street: "123 Main St",
      city: "Springfield",
      state: "IL",
      zip: "12345",
      phone: "+1 555-555-0100",
      website: "https://joespizza.example",
      type: "Restaurant",
      placeId: "ChIJabc123",
      lat: 33.69,
      lng: -78.89,
      businessStatus: "OPERATIONAL",
      rating: 4.4,
      userRatingCount: 212,
    });
  });

  it("parses full_address when the structured address fields are absent", async () => {
    const row = { name: "Sub Stop", full_address: "9 Pine Ave, Fairview, IL 12348", type: "Sandwich shop" };
    fetchMock.mockResolvedValueOnce(jsonResponse({ data: [row] }));
    const [c] = await lookupPlace("Sub Stop Fairview");
    expect(c).toMatchObject({ street: "9 Pine Ave", city: "Fairview", state: "IL", zip: "12348", type: "Restaurant" });
  });

  it("throws a typed bad_key error on 401", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: "Unauthorized" }, 401));
    await expect(lookupPlace("Joe's Pizza")).rejects.toMatchObject({
      name: "PlaceLookupError",
      code: "bad_key",
      status: 401,
    });
    await expect(
      (async () => {
        fetchMock.mockResolvedValueOnce(jsonResponse({}, 402));
        return lookupPlace("x y z");
      })(),
    ).rejects.toBeInstanceOf(PlaceLookupError);
  });

  it("falls back to Nominatim when Outscraper returns zero rows", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ data: [[]] }))
      .mockResolvedValueOnce(
        jsonResponse([
          {
            display_name: "Joe's Pizza, 123, Main Street, Springfield, Sample County, Illinois, 12345, United States",
            name: "Joe's Pizza",
            lat: "33.69",
            lon: "-78.89",
            address: { amenity: "Joe's Pizza", house_number: "123", road: "Main Street", city: "Springfield", state: "South Carolina", postcode: "12345" },
          },
        ]),
      );
    const res = await lookupPlace("Joe's Pizza Springfield IL");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toMatch(/^https:\/\/nominatim\.openstreetmap\.org\/search\?/);
    expect(res[0]).toMatchObject({
      source: "nominatim",
      name: "Joe's Pizza",
      street: "123 Main Street",
      city: "Springfield",
      state: "IL",
      zip: "12345",
      phone: "",
      website: "",
      lat: 33.69,
      lng: -78.89,
    });
  });
});

describe("lookupPlace — no key saved, no proxy", () => {
  beforeEach(disableGoogleProxy);

  it("goes straight to Nominatim with the project User-Agent", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([]));
    const res = await lookupPlace("Nowhere Diner");
    expect(res).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("nominatim.openstreetmap.org/search");
    expect(String(url)).toContain("addressdetails=1");
    expect(init.headers["User-Agent"]).toBe("BuildBridgeProspects/1.0");
  });

  it("returns [] for a blank query without fetching", async () => {
    expect(await lookupPlace("   ")).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

const googlePlace = {
  id: "places/abc",
  displayName: { text: "Joe's Pizza", languageCode: "en" },
  formattedAddress: "123 Main St, Springfield, IL 12345, USA",
  addressComponents: [
    { longText: "123", shortText: "123", types: ["street_number"] },
    { longText: "Main Street", shortText: "Main St", types: ["route"] },
    { longText: "Springfield", shortText: "Springfield", types: ["locality", "political"] },
    { longText: "Sample County", shortText: "Sample County", types: ["administrative_area_level_2", "political"] },
    { longText: "South Carolina", shortText: "IL", types: ["administrative_area_level_1", "political"] },
    { longText: "United States", shortText: "US", types: ["country", "political"] },
    { longText: "12345", shortText: "12345", types: ["postal_code"] },
  ],
  nationalPhoneNumber: "(555) 555-0100",
  websiteUri: "https://joespizza.example/",
  primaryType: "pizza_restaurant",
  types: ["pizza_restaurant", "restaurant", "food"],
  location: { latitude: 33.69, longitude: -78.89 },
  businessStatus: "OPERATIONAL",
  rating: 4.6,
  userRatingCount: 318,
};

describe("Google Places provider", () => {
  it("maps a Text Search place to a candidate", () => {
    expect(googlePlaceToCandidate(googlePlace)).toEqual({
      source: "google",
      name: "Joe's Pizza",
      street: "123 Main Street",
      city: "Springfield",
      state: "IL",
      zip: "12345",
      phone: "(555) 555-0100",
      website: "https://joespizza.example/",
      type: "Restaurant",
      placeId: "places/abc",
      lat: 33.69,
      lng: -78.89,
      businessStatus: "OPERATIONAL",
      rating: 4.6,
      userRatingCount: 318,
    });
  });

  it("falls back to formattedAddress when addressComponents are missing", () => {
    const c = googlePlaceToCandidate({ ...googlePlace, addressComponents: undefined });
    expect(c).toMatchObject({ street: "123 Main St", city: "Springfield", state: "IL", zip: "12345" });
  });

  it("takes precedence over Outscraper when a key is saved in localStorage", async () => {
    localStorage.setItem(LS_GOOGLE_KEY, "g-key");
    vi.mocked(loadOsApiKey).mockReturnValue("os-key");
    expect(availableProviders()).toEqual(["google", "outscraper", "nominatim"]);
    fetchMock.mockResolvedValueOnce(jsonResponse({ places: [googlePlace] }));
    const res = await lookupPlace("Joe's Pizza Springfield IL");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://places.googleapis.com/v1/places:searchText");
    expect(init.method).toBe("POST");
    expect(init.headers["X-Goog-Api-Key"]).toBe("g-key");
    expect(init.headers["X-Goog-FieldMask"]).toContain("places.addressComponents");
    expect(JSON.parse(init.body)).toEqual({ textQuery: "Joe's Pizza Springfield IL", maxResultCount: 3, regionCode: "US" });
    expect(res[0].source).toBe("google");
  });

  it("falls through to Outscraper when Google returns no places", async () => {
    localStorage.setItem(LS_GOOGLE_KEY, "g-key");
    vi.mocked(loadOsApiKey).mockReturnValue("os-key");
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ places: [] }))
      .mockResolvedValueOnce(jsonResponse({ data: [[osRow]] }));
    const res = await lookupPlace("Joe's Pizza");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res[0].source).toBe("outscraper");
  });

  it("throws bad_key on 403", async () => {
    localStorage.setItem(LS_GOOGLE_KEY, "g-key");
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: { status: "PERMISSION_DENIED" } }, 403));
    await expect(lookupPlace("Joe's Pizza")).rejects.toMatchObject({ code: "bad_key", status: 403 });
  });

  it("uses the API proxy with the rep session bearer when no key exists but a base does", async () => {
    expect(availableProviders()).toEqual(["google", "nominatim"]);
    fetchMock.mockResolvedValueOnce(jsonResponse({ places: [googlePlace] }));
    const res = await lookupPlace("Joe's Pizza Springfield IL");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://pt-api.test/api/places/searchText");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer test-session");
    expect(init.headers["X-Proxy-Secret"]).toBeUndefined();
    expect(init.headers["X-Goog-Api-Key"]).toBeUndefined();
    expect(init.headers["X-Goog-FieldMask"]).toContain("places.addressComponents");
    expect(JSON.parse(init.body)).toEqual({ textQuery: "Joe's Pizza Springfield IL", maxResultCount: 3, regionCode: "US" });
    expect(res[0].source).toBe("google");
  });

  it("biases Google Text Search toward the GPS fix when near is given", async () => {
    localStorage.setItem(LS_GOOGLE_KEY, "g-key");
    fetchMock.mockResolvedValueOnce(jsonResponse({ places: [googlePlace] }));
    await lookupPlace("Joe's Pizza", { near: { lat: 33.69, lng: -78.89 } });
    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(init.body)).toEqual({
      textQuery: "Joe's Pizza",
      maxResultCount: 3,
      regionCode: "US",
      locationBias: { circle: { center: { latitude: 33.69, longitude: -78.89 }, radius: 8000 } },
    });
  });

  it("omits locationBias when no GPS fix is given", async () => {
    localStorage.setItem(LS_GOOGLE_KEY, "g-key");
    fetchMock.mockResolvedValueOnce(jsonResponse({ places: [googlePlace] }));
    await lookupPlace("Joe's Pizza");
    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(init.body)).not.toHaveProperty("locationBias");
  });

  it("prefers the direct key over the proxy when both exist", async () => {
    localStorage.setItem(LS_GOOGLE_KEY, "g-key");
    fetchMock.mockResolvedValueOnce(jsonResponse({ places: [googlePlace] }));
    await lookupPlace("Joe's Pizza");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://places.googleapis.com/v1/places:searchText");
    expect(init.headers["X-Proxy-Secret"]).toBeUndefined();
  });

  it("does not attach the bearer when calling Google directly with a key", async () => {
    localStorage.setItem(LS_GOOGLE_KEY, "g-key");
    fetchMock.mockResolvedValueOnce(jsonResponse({ places: [googlePlace] }));
    await lookupPlace("Joe's Pizza");
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers.Authorization).toBeUndefined();
  });

  it("is unavailable when the proxy base is missing", () => {
    vi.stubEnv("VITE_AI_RANK_URL", "");
    vi.stubEnv("VITE_PLACES_PROXY", "");
    expect(availableProviders()).toEqual(["nominatim"]);
  });
});

describe("nameSimilarity", () => {
  it("is 1 for identical / punctuation-only differences and ~0 for unrelated names", () => {
    expect(nameSimilarity("Joe's Pizza", "Joes Pizza")).toBe(1);
    expect(nameSimilarity("The Sunrise Grill", "Sunrise")).toBeGreaterThanOrEqual(0.5);
    expect(nameSimilarity("Joe's Pizza", "Ocean Bait & Tackle")).toBeLessThan(0.25);
    expect(nameSimilarity("", "x")).toBe(0);
  });
  it("is symmetric", () => {
    expect(nameSimilarity("Sea Captain's House", "Captains House")).toBeCloseTo(
      nameSimilarity("Captains House", "Sea Captain's House"),
    );
  });
});

describe("lookupNearby", () => {
  const here = { lat: 33.69, lng: -78.89 };
  const near = (name: string, dLat: number, extra: Partial<typeof googlePlace> = {}) => ({
    ...googlePlace,
    id: `places/${name}`,
    displayName: { text: name },
    location: { latitude: here.lat + dLat, longitude: here.lng },
    ...extra,
  });

  it("calls Google searchNearby with the circle body and ranks by similarity then distance", async () => {
    localStorage.setItem(LS_GOOGLE_KEY, "g-key");
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ places: [near("Bait Shack", 0.0002), near("Joe's Pizza", 0.0006), near("Joes Pizzeria", 0.0004)] }),
    );
    const res = await lookupNearby(here.lat, here.lng, { hintName: "Joe's Pizza" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://places.googleapis.com/v1/places:searchNearby");
    expect(init.headers["X-Goog-Api-Key"]).toBe("g-key");
    expect(JSON.parse(init.body)).toEqual({
      locationRestriction: { circle: { center: { latitude: here.lat, longitude: here.lng }, radius: 120 } },
      maxResultCount: 20,
      rankPreference: "DISTANCE",
    });
    expect(res.map((c) => c.name)).toEqual(["Joe's Pizza", "Joes Pizzeria", "Bait Shack"]);
    expect(res[0].similarity).toBe(1);
    expect(res[0].distanceM).toBeGreaterThan(60);
    expect(res[0].distanceM).toBeLessThan(70);
    expect(res[2].similarity).toBeLessThan(0.3);
  });

  it("ranks purely by distance without a hint", () => {
    const cands: PlaceCandidate[] = [
      { source: "google", name: "Far", street: "", city: "", state: "", zip: "", phone: "", website: "", lat: 33.7, lng: -78.89 },
      { source: "google", name: "Close", street: "", city: "", state: "", zip: "", phone: "", website: "", lat: 33.6901, lng: -78.89 },
    ];
    const r = rankNearby(cands, here.lat, here.lng);
    expect(r.map((c) => c.name)).toEqual(["Close", "Far"]);
    expect(r[0].similarity).toBeUndefined();
    expect(r[0].distanceM).toBeLessThan(15);
  });

  it("calls the API proxy for searchNearby when no key exists but a base does", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ places: [near("Joe's Pizza", 0.0002)] }));
    const res = await lookupNearby(here.lat, here.lng, { hintName: "Joe's Pizza" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://pt-api.test/api/places/searchNearby");
    expect(init.headers.Authorization).toBe("Bearer test-session");
    expect(init.headers["X-Proxy-Secret"]).toBeUndefined();
    expect(init.headers["X-Goog-Api-Key"]).toBeUndefined();
    expect(res[0].name).toBe("Joe's Pizza");
  });

  it("falls back to a Nominatim reverse POI (with extratags) when no Google key or proxy is set", async () => {
    disableGoogleProxy();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        name: "Joe's Pizza",
        display_name: "Joe's Pizza, 123, Main Street, Springfield, South Carolina, 12345, United States",
        lat: "33.6901",
        lon: "-78.89",
        address: { amenity: "Joe's Pizza", house_number: "123", road: "Main Street", city: "Springfield", state: "South Carolina", postcode: "12345" },
        extratags: { amenity: "restaurant", cuisine: "pizza", phone: "+1 555 555 0100", website: "https://joespizza.example" },
      }),
    );
    const res = await lookupNearby(here.lat, here.lng, { hintName: "Joes Pizza" });
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/nominatim\.openstreetmap\.org\/reverse\?.*zoom=18/);
    expect(res).toHaveLength(1);
    expect(res[0]).toMatchObject({
      source: "nominatim",
      name: "Joe's Pizza",
      street: "123 Main Street",
      phone: "+1 555 555 0100",
      website: "https://joespizza.example",
      similarity: 1,
    });
    expect(res[0].distanceM).toBeLessThan(15);
  });

  it("returns [] when Nominatim reverse has no result", async () => {
    disableGoogleProxy();
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: "Unable to geocode" }));
    expect(await lookupNearby(0, 0)).toEqual([]);
  });
});

describe("chooseNearby", () => {
  const c = (name: string, similarity: number | undefined, distanceM: number): PlaceCandidate => ({
    source: "google", name, street: "", city: "", state: "", zip: "", phone: "", website: "", similarity, distanceM,
  });
  it("takes the top hit on a convincing name match", () => {
    expect(chooseNearby([c("Joe's", 0.8, 200), c("Other", 0.1, 5)])?.name).toBe("Joe's");
  });
  it("takes a lone hit within 60 m even without a name match", () => {
    expect(chooseNearby([c("Only", 0.1, 40)])?.name).toBe("Only");
    expect(chooseNearby([c("Only", undefined, 40)])?.name).toBe("Only");
    expect(chooseNearby([c("Only", 0.1, 90)])).toBeNull();
  });
  it("returns null for ambiguous or empty results", () => {
    expect(chooseNearby([c("A", 0.2, 10), c("B", 0.2, 12)])).toBeNull();
    expect(chooseNearby([])).toBeNull();
  });
});
