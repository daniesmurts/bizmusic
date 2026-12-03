import { pgTable, text, integer, boolean, timestamp, jsonb, pgEnum, uniqueIndex, index, doublePrecision, serial, varchar } from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";

// DB Types
export interface ScheduleTimeSlot {
  start: string;
  end: string;
}

export interface ScheduleConfig {
  monday?: ScheduleTimeSlot[];
  tuesday?: ScheduleTimeSlot[];
  wednesday?: ScheduleTimeSlot[];
  thursday?: ScheduleTimeSlot[];
  friday?: ScheduleTimeSlot[];
  saturday?: ScheduleTimeSlot[];
  sunday?: ScheduleTimeSlot[];
}

// Announcement Scheduling Types
export interface AnnouncementTimeRule {
  time: string; // "HH:mm"
  announcementId: string;
  days: ("mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun")[];
}

export interface AnnouncementScheduleConfig {
  frequency: number; // Play an announcement every N tracks (0 = disabled)
  mode: "sequential" | "random" | "weighted";
  timeRules: AnnouncementTimeRule[];
  weights: Record<string, number>; // announcementId -> weight (1-10)
}

// Enums - keep them as lowercase for DB if they were created that way, but Prisma usually keeps them as defined
export const roleEnum = pgEnum("role", ["ADMIN", "BUSINESS_OWNER", "STAFF", "PARTNER"]);
export const subscriptionStatusEnum = pgEnum("subscription_status", ["INACTIVE", "ACTIVE", "EXPIRED"]);
export const billingIntervalEnum = pgEnum("billing_interval", ["monthly", "yearly"]);
export const userTypeEnum = pgEnum("user_type", ["BUSINESS", "CREATOR"]);
export const documentStatusEnum = pgEnum("document_status", ["GENERATING", "READY", "FAILED"]);
export const platformAnnouncementAccessEnum = pgEnum("platform_announcement_access", ["FREE", "PAID"]);
export const platformAnnouncementSourceEnum = pgEnum("platform_announcement_source", ["UPLOAD", "TTS"]);
export const trackReactionTypeEnum = pgEnum("track_reaction_type", ["LIKE", "DISLIKE"]);
export const demoRequestStatusEnum = pgEnum("demo_request_status", ["PENDING", "CONTACTED", "COMPLETED", "CANCELLED"]);
export const supportConversationStatusEnum = pgEnum("support_conversation_status", ["OPEN", "PENDING", "CLOSED"]);
export const supportPriorityEnum = pgEnum("support_priority", ["LOW", "NORMAL", "HIGH", "URGENT"]);
export const supportCategoryEnum = pgEnum("support_category", ["GENERAL", "TECHNICAL", "BILLING", "LEGAL"]);
export const supportMessageDirectionEnum = pgEnum("support_message_direction", ["USER", "SUPPORT", "SYSTEM"]);
export const supportMessageSourceEnum = pgEnum("support_message_source", ["PUBLIC_WIDGET", "DASHBOARD", "ADMIN"]);
export const supportDeliveryProviderEnum = pgEnum("support_delivery_provider", ["TELEGRAM", "BITRIX24"]);
export const supportDeliveryStatusEnum = pgEnum("support_delivery_status", ["PENDING", "SENT", "FAILED"]);

// Users Table
export const users = pgTable("users", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  email: text("email").notNull().unique(),
  // null = no password yet (invited staff must set one via invite link)
  passwordHash: text("passwordHash"),
  emailVerifiedAt: timestamp("emailVerifiedAt"),
  disabledAt: timestamp("disabledAt"),
  // Bumped on password change / deactivation to invalidate existing sessions.
  sessionVersion: integer("sessionVersion").default(0).notNull(),
  role: roleEnum("role").default("BUSINESS_OWNER").notNull(),
  userType: userTypeEnum("userType").default("BUSINESS").notNull(),
  phone: text("phone"),
  assignedLocationId: text("assignedLocationId"),
  termsAccepted: boolean("termsAccepted").default(false).notNull(),
  termsAcceptedAt: timestamp("termsAcceptedAt"),
  referredByAgentId: text("referredByAgentId"),
  referralCodeUsed: text("referralCodeUsed"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
}, (t) => ({
  assignedLocationIdx: index("idx_users_assigned_location").on(t.assignedLocationId),
  referredByAgentIdx: index("users_referred_by_agent_id_idx").on(t.referredByAgentId),
}));

export const authTokenTypeEnum = pgEnum("auth_token_type", ["EMAIL_VERIFY", "PASSWORD_RESET", "INVITE"]);

// One-time tokens/codes. Only the SHA-256 hash is stored.
export const authTokens = pgTable("auth_tokens", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("userId").references(() => users.id, { onDelete: "cascade" }).notNull(),
  type: authTokenTypeEnum("type").notNull(),
  tokenHash: text("tokenHash").notNull(),
  attempts: integer("attempts").default(0).notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  usedAt: timestamp("usedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (t) => ({
  userTypeIdx: index("auth_tokens_user_type_idx").on(t.userId, t.type),
  tokenHashIdx: index("auth_tokens_token_hash_idx").on(t.tokenHash),
}));

// Failed logins / code requests, for DB-backed rate limiting across container instances.
export const authAttempts = pgTable("auth_attempts", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  key: text("key").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (t) => ({
  keyCreatedIdx: index("auth_attempts_key_created_idx").on(t.key, t.createdAt),
}));

export const legalAcceptanceEvents = pgTable("legal_acceptance_events", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("userId").references(() => users.id, { onDelete: "cascade" }).notNull(),
  acceptedAt: timestamp("acceptedAt").defaultNow().notNull(),
  source: text("source").default("unknown").notNull(),
  ipAddress: text("ipAddress"),
  userAgent: text("userAgent"),
  termsVersion: text("termsVersion"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

// Businesses Table
export const businesses = pgTable("businesses", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("userId").references(() => users.id).notNull(),
  inn: text("inn").notNull().unique(),
  ogrn: text("ogrn"),
  kpp: text("kpp"),
  legalName: text("legalName").notNull(),
  address: text("address").notNull(),
  phone: text("phone"),
  contactPerson: text("contactPerson"),
  businessType: text("businessType"),
  businessCategory: text("businessCategory"),
  bankName: text("bankName"),
  bik: text("bik"),
  settlementAccount: text("settlementAccount"),
  corrAccount: text("corrAccount"),
  subscriptionStatus: subscriptionStatusEnum("subscriptionStatus").default("INACTIVE").notNull(),
  subscriptionExpiresAt: timestamp("subscriptionExpiresAt"),
  trialEndsAt: timestamp("trialEndsAt"),
  rebillId: text("rebillId"),
  cardMask: text("cardMask"),
  cardExpiry: text("cardExpiry"),
  currentPlanSlug: text("currentPlanSlug"),
  billingInterval: billingIntervalEnum("billingInterval").default("monthly").notNull(),
  cancelAtPeriodEnd: boolean("cancelAtPeriodEnd").default(false).notNull(),
  ttsMonthlyUsed: integer("ttsMonthlyUsed").default(0).notNull(),
  ttsMonthlyPeriodStart: timestamp("ttsMonthlyPeriodStart"),
  ttsMonthlyPeriodEnd: timestamp("ttsMonthlyPeriodEnd"),
  aiMonthlyUsed: integer("aiMonthlyUsed").default(0).notNull(),
  aiMonthlyPeriodStart: timestamp("aiMonthlyPeriodStart"),
  aiMonthlyPeriodEnd: timestamp("aiMonthlyPeriodEnd"),
  brandVoiceMonthlyUsed: integer("brandVoiceMonthlyUsed").default(0).notNull(),
  brandVoiceMonthlyPeriodStart: timestamp("brandVoiceMonthlyPeriodStart"),
  brandVoiceMonthlyPeriodEnd: timestamp("brandVoiceMonthlyPeriodEnd"),
  brandVoiceOverageCharsPurchased: integer("brandVoiceOverageCharsPurchased").default(0).notNull(),
  // Подарочный доступ (розыгрыш, партнёрство), выданный администратором без оплаты.
  // Заполнено, пока текущий период подарочный; очищается при первой оплате.
  giftedUntil: timestamp("giftedUntil"),
  giftNote: text("giftNote"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
}, (t) => ({
  userIdIdx: index("businesses_user_id_idx").on(t.userId),
  subscriptionStatusIdx: index("businesses_subscription_status_idx").on(t.subscriptionStatus),
  subscriptionExpiresAtIdx: index("businesses_subscription_expires_at_idx").on(t.subscriptionExpiresAt),
}));

// Locations Table
export const locations = pgTable("locations", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  businessId: text("businessId").references(() => businesses.id).notNull(),
  name: text("name").notNull(),
  address: text("address").notNull(),
  deviceId: text("deviceId").unique(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
}, (t) => ({
  businessIdIdx: index("locations_business_id_idx").on(t.businessId),
}));

// Wave Settings Table
export const waveSettings = pgTable("wave_settings", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  businessId: text("businessId").references(() => businesses.id, { onDelete: "cascade" }).notNull().unique(),
  energyPreference: integer("energyPreference").default(5).notNull(),
  vocalPreference: text("vocalPreference").default('both').notNull(),
  focusProfile: text("focusProfile").default('none').notNull(),
  // Announcement auto-scheduling
  announcementScheduleEnabled: boolean("announcementScheduleEnabled").default(false).notNull(),
  announcementScheduleConfig: jsonb("announcementScheduleConfig").$type<AnnouncementScheduleConfig>().default({
    frequency: 0,
    mode: "sequential",
    timeRules: [],
    weights: {},
  }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
});

// Tracks Table
export const tracks = pgTable("tracks", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  title: text("title").notNull(),
  artist: text("artist").notNull(),
  fileUrl: text("fileUrl").notNull(),
  duration: integer("duration").notNull(),
  bpm: integer("bpm"),
  genre: text("genre").default("Unknown"),
  moodTags: text("moodTags").array().$defaultFn(() => ([] as string[])).notNull(),
  isExplicit: boolean("isExplicit").default(false).notNull(),
  isFeatured: boolean("isFeatured").default(false).notNull(),
  isAnnouncement: boolean("isAnnouncement").default(false).notNull(),
  rightsStatus: text("rightsStatus").default("Direct Owner"),
  territoryRestriction: text("territoryRestriction").array(),
  vocalType: text("vocalType").default("Instrumental"),
  language: text("language").default("Russian"),
  timeSuitability: text("timeSuitability").array(),
  businessId: text("businessId").references(() => businesses.id, { onDelete: "cascade" }),
  energyLevel: integer("energyLevel"),
  downloadsCount: integer("downloadsCount").default(0).notNull(),
  sharesCount: integer("sharesCount").default(0).notNull(),
  artistId: text("artistId").references(() => artists.id),
  albumId: text("albumId").references(() => albums.id),
  trackNumber: integer("trackNumber"),
  coverUrl: text("coverUrl"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
}, (t) => ({
  businessIdIdx: index("tracks_business_id_idx").on(t.businessId),
  isFeaturedIdx: index("tracks_is_featured_idx").on(t.isFeatured),
  isAnnouncementIdx: index("tracks_is_announcement_idx").on(t.isAnnouncement),
  artistIdIdx: index("tracks_artist_id_idx").on(t.artistId),
  createdAtIdx: index("tracks_created_at_idx").on(t.createdAt),
}));

// Albums Table
export const albums = pgTable("albums", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  title: text("title").notNull(),
  artist: text("artist").notNull(),
  artistId: text("artistId").references(() => artists.id),
  coverUrl: text("coverUrl"),
  description: text("description"),
  releaseDate: timestamp("releaseDate"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
});

// Artists Table
export const artists = pgTable("artists", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  imageUrl: text("imageUrl"),
  bio: text("bio"),
  isFeatured: boolean("isFeatured").default(false).notNull(),
  externalLinks: jsonb("externalLinks").$type<{
    spotify?: string;
    vk?: string;
    appleMusic?: string;
    website?: string;
  }>().default({}).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
});

// Playlists Table
export const playlists = pgTable("playlists", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  businessId: text("businessId").references(() => businesses.id),
  name: text("name").notNull(),
  scheduleConfig: jsonb("scheduleConfig").$type<ScheduleConfig>(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
});

// PlaylistTracks Join Table
export const playlistTracks = pgTable("playlist_tracks", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  playlistId: text("playlistId").references(() => playlists.id, { onDelete: "cascade" }).notNull(),
  trackId: text("trackId").references(() => tracks.id, { onDelete: "cascade" }).notNull(),
  position: integer("position").default(0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
}, (t) => ({
  playlistTrackUnique: uniqueIndex("playlist_track_unique").on(t.playlistId, t.trackId),
  playlistPositionIndex: index("playlist_position_idx").on(t.playlistId, t.position),
}));

// Location -> active playlist assignment for rollout and playback targeting
export const locationPlaylistAssignments = pgTable("location_playlist_assignments", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  businessId: text("businessId").references(() => businesses.id, { onDelete: "cascade" }).notNull(),
  locationId: text("locationId").references(() => locations.id, { onDelete: "cascade" }).notNull().unique(),
  playlistId: text("playlistId").references(() => playlists.id, { onDelete: "cascade" }).notNull(),
  updatedByUserId: text("updatedByUserId").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
}, (t) => ({
  businessLocationIdx: index("location_playlist_assignments_business_location_idx").on(t.businessId, t.locationId),
  playlistIdx: index("location_playlist_assignments_playlist_idx").on(t.playlistId),
}));

// PlayLogs Table
export const playLogs = pgTable("play_logs", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  locationId: text("locationId").references(() => locations.id),
  businessId: text("businessId").references(() => businesses.id),
  trackId: text("trackId").references(() => tracks.id).notNull(),
  playedAt: timestamp("playedAt").defaultNow().notNull(),
}, (t) => ({
  trackIdIdx: index("play_logs_track_id_idx").on(t.trackId),
  businessIdIdx: index("play_logs_business_id_idx").on(t.businessId),
  locationIdIdx: index("play_logs_location_id_idx").on(t.locationId),
  playedAtIdx: index("play_logs_played_at_idx").on(t.playedAt),
  // Composite indexes for analytics range queries (businessId/locationId + date range)
  businessPlayedAtIdx: index("play_logs_business_played_at_idx").on(t.businessId, t.playedAt),
  locationPlayedAtIdx: index("play_logs_location_played_at_idx").on(t.locationId, t.playedAt),
}));

// Song of the Week Table
export const songOfTheWeek = pgTable("song_of_the_week", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  trackId: text("trackId").references(() => tracks.id, { onDelete: "cascade" }).notNull(),
  postedAt: timestamp("postedAt").defaultNow().notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (t) => ({
  activeIdx: uniqueIndex("idx_song_of_week_active").on(t.isActive).where(sql`${t.isActive} = true`),
  expiresAtIdx: index("idx_song_of_week_expires_at").on(t.expiresAt),
  postedAtIdx: index("idx_song_of_week_posted_at").on(t.postedAt),
}));

export const trackDownloadEvents = pgTable("track_download_events", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  trackId: text("trackId").references(() => tracks.id, { onDelete: "cascade" }).notNull(),
  songOfWeekId: text("songOfWeekId").references(() => songOfTheWeek.id, { onDelete: "set null" }),
  source: text("source").default("unknown").notNull(),
  ipHash: text("ipHash"),
  userAgent: text("userAgent"),
  referer: text("referer"),
  downloadedAt: timestamp("downloadedAt").defaultNow().notNull(),
}, (t) => ({
  trackDownloadedIdx: index("track_download_events_track_downloaded_idx").on(t.trackId, t.downloadedAt),
  downloadedAtIdx: index("track_download_events_downloaded_at_idx").on(t.downloadedAt),
  sourceIdx: index("track_download_events_source_idx").on(t.source),
  songOfWeekIdx: index("track_download_events_song_of_week_idx").on(t.songOfWeekId),
}));

export const trackReactions = pgTable("track_reactions", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("userId").references(() => users.id, { onDelete: "cascade" }).notNull(),
  trackId: text("trackId").references(() => tracks.id, { onDelete: "cascade" }).notNull(),
  reactionType: trackReactionTypeEnum("reactionType").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
}, (t) => ({
  userTrackUnique: uniqueIndex("track_reactions_user_track_unique").on(t.userId, t.trackId),
  trackReactionTypeIdx: index("track_reactions_track_type_idx").on(t.trackId, t.reactionType),
  trackReactionCreatedAtIdx: index("track_reactions_created_at_idx").on(t.createdAt),
}));

// Licenses Table
export const licenses = pgTable("licenses", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  businessId: text("businessId").references(() => businesses.id).notNull(),
  licenseNumber: text("licenseNumber").notNull().unique(),
  signingName: text("signingName").notNull(),
  issuedAt: timestamp("issuedAt").defaultNow().notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  validFrom: timestamp("validFrom").notNull(),
  validTo: timestamp("validTo").notNull(),
  totalCost: doublePrecision("totalCost").default(0).notNull(),
  pdfUrl: text("pdfUrl").notNull(),
  documentStatus: documentStatusEnum("documentStatus").default("READY").notNull(),
  generationError: text("generationError"),
  agreementAcceptedAt: timestamp("agreementAcceptedAt"),
  agreementAcceptedIp: text("agreementAcceptedIp"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

// VoiceAnnouncements Table
export const voiceAnnouncements = pgTable("voice_announcements", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  businessId: text("businessId").references(() => businesses.id, { onDelete: "cascade" }).notNull(),
  trackId: text("trackId").references(() => tracks.id, { onDelete: "cascade" }).notNull(),
  platformAnnouncementId: text("platformAnnouncementId").references(() => platformAnnouncementProducts.id, { onDelete: "set null" }),
  brandVoiceModelId: text("brandVoiceModelId").references(() => brandVoiceModels.id, { onDelete: "set null" }),
  text: text("text").notNull(),
  languageCode: text("languageCode").default("ru-RU").notNull(),
  provider: text("provider").default("google").notNull(),
  voiceName: text("voiceName").notNull(),
  speakingRate: doublePrecision("speakingRate").default(1.0).notNull(),
  pitch: doublePrecision("pitch").default(0.0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
});

export const voiceActors = pgTable("voice_actors", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  businessId: text("businessId").references(() => businesses.id, { onDelete: "cascade" }).notNull(),
  fullName: text("fullName").notNull(),
  email: text("email").notNull(),
  phone: text("phone"),
  role: text("role").default("employee").notNull(),
  consentDocumentUrl: text("consentDocumentUrl"),
  consentVersion: text("consentVersion"),
  consentAcceptedAt: timestamp("consentAcceptedAt"),
  consentIpAddress: text("consentIpAddress"),
  consentUserAgent: text("consentUserAgent"),
  consentRevokedAt: timestamp("consentRevokedAt"),
  consentToken: text("consentToken").unique(),
  consentTokenExpiresAt: timestamp("consentTokenExpiresAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
}, (t) => ({
  businessEmailIdx: index("voice_actors_business_email_idx").on(t.businessId, t.email),
}));

export const brandVoiceModels = pgTable("brand_voice_models", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  businessId: text("businessId").references(() => businesses.id, { onDelete: "cascade" }).notNull(),
  actorId: text("actorId").references(() => voiceActors.id, { onDelete: "restrict" }).notNull(),
  status: text("status").default("PENDING").notNull(),
  provider: text("provider").default("external").notNull(),
  providerModelId: text("providerModelId"),
  providerJobId: text("providerJobId"),
  subscriptionTier: text("subscriptionTier"),
  setupPaymentId: text("setupPaymentId").references(() => payments.id, { onDelete: "set null" }),
  monthlyCharsLimit: integer("monthlyCharsLimit").default(0).notNull(),
  monthlyCharsUsed: integer("monthlyCharsUsed").default(0).notNull(),
  monthlyPeriodStart: timestamp("monthlyPeriodStart"),
  monthlyPeriodEnd: timestamp("monthlyPeriodEnd"),
  samplesRequiredMinutes: integer("samplesRequiredMinutes").default(10).notNull(),
  samplesUploadedSeconds: integer("samplesUploadedSeconds").default(0).notNull(),
  qualityScore: integer("qualityScore"),
  consentCheckedAt: timestamp("consentCheckedAt"),
  trainingStartedAt: timestamp("trainingStartedAt"),
  trainingCompletedAt: timestamp("trainingCompletedAt"),
  estimatedCompletionAt: timestamp("estimatedCompletionAt"),
  errorMessage: text("errorMessage"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
}, (t) => ({
  businessStatusIdx: index("brand_voice_models_business_status_idx").on(t.businessId, t.status),
  actorIdx: index("brand_voice_models_actor_idx").on(t.actorId),
  providerModelIdx: uniqueIndex("brand_voice_models_provider_model_unique").on(t.provider, t.providerModelId),
}));

export const voiceSamples = pgTable("voice_samples", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  actorId: text("actorId").references(() => voiceActors.id, { onDelete: "cascade" }).notNull(),
  modelId: text("modelId").references(() => brandVoiceModels.id, { onDelete: "set null" }),
  fileUrl: text("fileUrl").notNull(),
  fileName: text("fileName").notNull(),
  fileSizeBytes: integer("fileSizeBytes"),
  mimeType: text("mimeType"),
  durationSeconds: integer("durationSeconds"),
  transcript: text("transcript"),
  approvalStatus: text("approvalStatus").default("PENDING").notNull(),
  approvalReason: text("approvalReason"),
  approvedAt: timestamp("approvedAt"),
  uploadedAt: timestamp("uploadedAt").defaultNow().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (t) => ({
  actorApprovalIdx: index("voice_samples_actor_approval_idx").on(t.actorId, t.approvalStatus),
  modelUploadedIdx: index("voice_samples_model_uploaded_idx").on(t.modelId, t.uploadedAt),
}));

export const brandVoiceUsageEvents = pgTable("brand_voice_usage_events", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  businessId: text("businessId").references(() => businesses.id, { onDelete: "cascade" }).notNull(),
  modelId: text("modelId").references(() => brandVoiceModels.id, { onDelete: "cascade" }).notNull(),
  announcementId: text("announcementId").references(() => voiceAnnouncements.id, { onDelete: "set null" }),
  provider: text("provider").notNull(),
  charsCount: integer("charsCount").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (t) => ({
  businessCreatedIdx: index("brand_voice_usage_events_business_created_idx").on(t.businessId, t.createdAt),
  modelCreatedIdx: index("brand_voice_usage_events_model_created_idx").on(t.modelId, t.createdAt),
}));

export const announcementTemplates = pgTable("announcement_templates", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: text("name").notNull(),
  title: text("title").notNull(),
  text: text("text").notNull(),
  pack: text("pack").default("base").notNull(),
  packLabel: text("packLabel").default("Базовые").notNull(),
  provider: text("provider").default("sberbank").notNull(),
  isSeasonal: boolean("isSeasonal").default(false).notNull(),
  seasonCode: text("seasonCode"),
  isPublished: boolean("isPublished").default(true).notNull(),
  sortOrder: integer("sortOrder").default(0).notNull(),
  createdByUserId: text("createdByUserId").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
}, (t) => ({
  publishedSortIdx: index("announcement_templates_published_sort_idx").on(t.isPublished, t.sortOrder, t.createdAt),
  packIdx: index("announcement_templates_pack_idx").on(t.pack, t.isPublished),
}));

export const announcementJingles = pgTable("announcement_jingles", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: text("name").notNull(),
  fileUrl: text("fileUrl").notNull(),
  duration: integer("duration").default(0).notNull(),
  position: text("position").default("intro").notNull(), // intro | outro
  volumeDb: integer("volumeDb").default(-6).notNull(),
  isPublished: boolean("isPublished").default(true).notNull(),
  sortOrder: integer("sortOrder").default(0).notNull(),
  createdByUserId: text("createdByUserId").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
}, (t) => ({
  publishedSortIdx: index("announcement_jingles_published_sort_idx").on(t.isPublished, t.sortOrder, t.createdAt),
  positionPublishedIdx: index("announcement_jingles_position_published_idx").on(t.position, t.isPublished),
}));

export const announcementBulkJobs = pgTable("announcement_bulk_jobs", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  businessId: text("businessId").references(() => businesses.id, { onDelete: "cascade" }).notNull(),
  createdByUserId: text("createdByUserId").references(() => users.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  text: text("text").notNull(),
  ssmlText: text("ssmlText"),
  provider: text("provider").default("sberbank").notNull(),
  voiceName: text("voiceName").notNull(),
  speakingRate: doublePrecision("speakingRate").default(1.0).notNull(),
  pitch: doublePrecision("pitch").default(0.0).notNull(),
  jingleId: text("jingleId").references(() => announcementJingles.id, { onDelete: "set null" }),
  status: text("status").default("PENDING").notNull(),
  totalTargets: integer("totalTargets").default(0).notNull(),
  successTargets: integer("successTargets").default(0).notNull(),
  failedTargets: integer("failedTargets").default(0).notNull(),
  generatedAnnouncementId: text("generatedAnnouncementId").references(() => voiceAnnouncements.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
}, (t) => ({
  businessCreatedIdx: index("announcement_bulk_jobs_business_created_idx").on(t.businessId, t.createdAt),
  statusCreatedIdx: index("announcement_bulk_jobs_status_created_idx").on(t.status, t.createdAt),
}));

export const announcementBulkJobTargets = pgTable("announcement_bulk_job_targets", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  jobId: text("jobId").references(() => announcementBulkJobs.id, { onDelete: "cascade" }).notNull(),
  locationId: text("locationId").references(() => locations.id, { onDelete: "set null" }),
  playlistId: text("playlistId").references(() => playlists.id, { onDelete: "set null" }),
  announcementId: text("announcementId").references(() => voiceAnnouncements.id, { onDelete: "set null" }),
  trackId: text("trackId").references(() => tracks.id, { onDelete: "set null" }),
  status: text("status").default("PENDING").notNull(),
  errorMessage: text("errorMessage"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
}, (t) => ({
  jobStatusIdx: index("announcement_bulk_job_targets_job_status_idx").on(t.jobId, t.status),
  playlistIdx: index("announcement_bulk_job_targets_playlist_idx").on(t.playlistId),
  locationIdx: index("announcement_bulk_job_targets_location_idx").on(t.locationId),
}));

export const platformAnnouncementProducts = pgTable("platform_announcement_products", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  trackId: text("trackId").references(() => tracks.id, { onDelete: "cascade" }).notNull().unique(),
  createdByUserId: text("createdByUserId").references(() => users.id, { onDelete: "set null" }),
  description: text("description"),
  transcript: text("transcript"),
  languageCode: text("languageCode").default("ru-RU").notNull(),
  provider: text("provider").default("uploaded").notNull(),
  voiceName: text("voiceName").default("uploaded").notNull(),
  speakingRate: doublePrecision("speakingRate").default(1.0).notNull(),
  pitch: doublePrecision("pitch").default(0.0).notNull(),
  accessModel: platformAnnouncementAccessEnum("accessModel").default("FREE").notNull(),
  priceKopeks: integer("priceKopeks").default(0).notNull(),
  isFeatured: boolean("isFeatured").default(false).notNull(),
  isPublished: boolean("isPublished").default(true).notNull(),
  sourceType: platformAnnouncementSourceEnum("sourceType").notNull(),
  sortOrder: integer("sortOrder").default(0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
}, (t) => ({
  featuredPublishedIdx: index("platform_announcement_featured_published_idx").on(t.isFeatured, t.isPublished, t.sortOrder),
  accessModelIdx: index("platform_announcement_access_model_idx").on(t.accessModel),
}));

export const ttsCreditLots = pgTable("tts_credit_lots", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  businessId: text("businessId").references(() => businesses.id, { onDelete: "cascade" }).notNull(),
  creditsTotal: integer("creditsTotal").notNull(),
  creditsRemaining: integer("creditsRemaining").notNull(),
  purchasedAt: timestamp("purchasedAt").defaultNow().notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  paymentId: text("paymentId").references(() => payments.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
}, (t) => ({
  businessExpiryIdx: index("tts_credit_lots_business_expiry_idx").on(t.businessId, t.expiresAt),
  paymentUniqueIdx: uniqueIndex("tts_credit_lots_payment_unique").on(t.paymentId),
}));

export const ttsUsageEvents = pgTable("tts_usage_events", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  businessId: text("businessId").references(() => businesses.id, { onDelete: "cascade" }).notNull(),
  announcementId: text("announcementId").references(() => voiceAnnouncements.id, { onDelete: "set null" }),
  provider: text("provider").notNull(),
  sourceType: text("sourceType").notNull(),
  consumedCredits: integer("consumedCredits").notNull().default(1),
  charsCount: integer("charsCount").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (t) => ({
  businessCreatedIdx: index("tts_usage_events_business_created_idx").on(t.businessId, t.createdAt),
}));

export const aiUsageEvents = pgTable("ai_usage_events", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  businessId: text("businessId").references(() => businesses.id, { onDelete: "cascade" }).notNull(),
  provider: text("provider").notNull(),
  sourceType: text("sourceType").notNull(),
  charsCount: integer("charsCount").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (t) => ({
  businessCreatedIdx: index("ai_usage_events_business_created_idx").on(t.businessId, t.createdAt),
}));

// Blog Related Tables
export const blogCategories = pgTable("blog_categories", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: text("name").notNull().unique(),
});

export const blogPosts = pgTable("blog_posts", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  title: text("title").notNull(),
  slug: text("slug").notNull().unique(),
  excerpt: text("excerpt").notNull(),
  content: text("content").notNull(),
  categoryId: text("categoryId").references(() => blogCategories.id).notNull(),
  authorId: text("authorId").references(() => users.id).notNull(),
  imageUrl: text("imageUrl").notNull(),
  published: boolean("published").default(false).notNull(),
  featured: boolean("featured").default(false).notNull(),
  views: integer("views").default(0).notNull(),
  publishedAt: timestamp("publishedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
}, (t) => ({
  slugIdx: index("blog_post_slug_idx").on(t.slug),
  categoryIdx: index("blog_post_category_idx").on(t.categoryId),
  publishedIdx: index("blog_post_published_idx").on(t.published),
}));

export const blogPostTags = pgTable("blog_post_tags", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  postId: text("postId").references(() => blogPosts.id, { onDelete: "cascade" }).notNull(),
  tagName: text("tagName").notNull(),
}, (t) => ({
  postIdx: index("blog_post_tags_post_idx").on(t.postId),
  tagIdx: index("blog_post_tags_tag_idx").on(t.tagName),
}));

// Payments Table
export const payments = pgTable("payments", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  businessId: text("businessId").references(() => businesses.id).notNull(),
  amount: integer("amount").notNull(),
  status: text("status").notNull(),
  tbankPaymentId: text("tbankPaymentId").unique(),
  orderId: text("orderId").notNull().unique(),
  paymentType: text("paymentType").default("subscription").notNull(),
  metadata: jsonb("metadata").$type<Record<string, string | number | boolean | null>>().default({}).notNull(),
  recurrent: boolean("recurrent").default(false).notNull(),
  rebillId: text("rebillId"),
  errorCode: text("errorCode"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
}, (t) => ({
  businessIdCreatedAtIdx: index("payments_business_id_created_at_idx").on(t.businessId, t.createdAt),
}));

export const businessAnnouncementAcquisitions = pgTable("business_announcement_acquisitions", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  businessId: text("businessId").references(() => businesses.id, { onDelete: "cascade" }).notNull(),
  platformAnnouncementId: text("platformAnnouncementId").references(() => platformAnnouncementProducts.id, { onDelete: "cascade" }).notNull(),
  paymentId: text("paymentId").references(() => payments.id, { onDelete: "set null" }),
  importedAnnouncementId: text("importedAnnouncementId").references(() => voiceAnnouncements.id, { onDelete: "set null" }),
  pricePaidKopeks: integer("pricePaidKopeks").default(0).notNull(),
  claimedAt: timestamp("claimedAt").defaultNow().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
}, (t) => ({
  businessPlatformUniqueIdx: uniqueIndex("business_announcement_acquisition_unique").on(t.businessId, t.platformAnnouncementId),
  paymentUniqueIdx: uniqueIndex("business_announcement_acquisition_payment_unique").on(t.paymentId),
  businessClaimedIdx: index("business_announcement_acquisition_business_claimed_idx").on(t.businessId, t.claimedAt),
}));

export const supportConversations = pgTable("support_conversations", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  publicSessionKey: text("publicSessionKey"),
  userId: text("userId").references(() => users.id, { onDelete: "set null" }),
  businessId: text("businessId").references(() => businesses.id, { onDelete: "set null" }),
  assignedToUserId: text("assignedToUserId").references(() => users.id, { onDelete: "set null" }),
  visitorName: text("visitorName"),
  visitorEmail: text("visitorEmail"),
  visitorPhone: text("visitorPhone"),
  subject: text("subject"),
  category: supportCategoryEnum("category").default("GENERAL").notNull(),
  priority: supportPriorityEnum("priority").default("NORMAL").notNull(),
  status: supportConversationStatusEnum("status").default("OPEN").notNull(),
  bitrixTaskId: text("bitrixTaskId"),
  lastMessageAt: timestamp("lastMessageAt").defaultNow().notNull(),
  closedAt: timestamp("closedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
}, (t) => ({
  statusLastMessageIdx: index("idx_support_conversations_status_last_message").on(t.status, t.lastMessageAt),
  userCreatedIdx: index("idx_support_conversations_user_created").on(t.userId, t.createdAt),
  businessCreatedIdx: index("idx_support_conversations_business_created").on(t.businessId, t.createdAt),
  publicSessionKeyIdx: index("idx_support_conversations_public_session_key").on(t.publicSessionKey),
}));

export const supportMessages = pgTable("support_messages", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  conversationId: text("conversationId").references(() => supportConversations.id, { onDelete: "cascade" }).notNull(),
  senderUserId: text("senderUserId").references(() => users.id, { onDelete: "set null" }),
  direction: supportMessageDirectionEnum("direction").notNull(),
  source: supportMessageSourceEnum("source").notNull(),
  body: text("body").notNull(),
  isInternal: boolean("isInternal").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (t) => ({
  conversationCreatedIdx: index("idx_support_messages_conversation_created").on(t.conversationId, t.createdAt),
  senderCreatedIdx: index("idx_support_messages_sender_created").on(t.senderUserId, t.createdAt),
}));

export const supportMessageDeliveries = pgTable("support_message_deliveries", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  messageId: text("messageId").references(() => supportMessages.id, { onDelete: "cascade" }).notNull(),
  provider: supportDeliveryProviderEnum("provider").notNull(),
  status: supportDeliveryStatusEnum("status").default("PENDING").notNull(),
  target: text("target").notNull(),
  externalId: text("externalId"),
  attemptCount: integer("attemptCount").default(0).notNull(),
  lastError: text("lastError"),
  lastAttemptAt: timestamp("lastAttemptAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
}, (t) => ({
  messageProviderTargetUnique: uniqueIndex("support_message_delivery_unique_target").on(t.messageId, t.provider, t.target),
  statusUpdatedIdx: index("idx_support_message_deliveries_status_updated").on(t.status, t.updatedAt),
}));

// ─── Referral & Affiliate System ──────────────────────────────────────────────

export const referralAgents = pgTable("referral_agents", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("userId").references(() => users.id, { onDelete: "cascade" }).notNull(),
  referralCode: text("referralCode").notNull().unique(),
  status: text("status").default("active").notNull(),
  commissionRate: doublePrecision("commissionRate").default(0.30).notNull(),
  fullName: text("fullName"),
  phone: text("phone"),
  city: text("city"),
  telegramChatId: text("telegramChatId"),
  emailAlias: text("emailAlias").unique(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
}, (t) => ({
  referralCodeIdx: index("referral_agents_code_idx").on(t.referralCode),
  userIdIdx: index("referral_agents_user_id_idx").on(t.userId),
  emailAliasIdx: uniqueIndex("referral_agents_email_alias_idx").on(t.emailAlias),
}));

export const referralClicks = pgTable("referral_clicks", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  agentId: text("agentId").references(() => referralAgents.id, { onDelete: "cascade" }).notNull(),
  referralCode: text("referralCode").notNull(),
  ipAddress: text("ipAddress"),
  userAgent: text("userAgent"),
  convertedUserId: text("convertedUserId").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (t) => ({
  agentIdIdx: index("referral_clicks_agent_id_idx").on(t.agentId),
  convertedUserIdIdx: index("referral_clicks_converted_user_id_idx").on(t.convertedUserId),
}));

export const referralConversions = pgTable("referral_conversions", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  agentId: text("agentId").references(() => referralAgents.id, { onDelete: "cascade" }).notNull(),
  referredUserId: text("referredUserId").references(() => users.id, { onDelete: "cascade" }).notNull().unique(),
  businessId: text("businessId").references(() => businesses.id, { onDelete: "cascade" }).notNull(),
  status: text("status").default("trial").notNull(),
  firstPaymentAt: timestamp("firstPaymentAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (t) => ({
  agentIdIdx: index("referral_conversions_agent_id_idx").on(t.agentId),
  referredUserIdIdx: index("referral_conversions_referred_user_id_idx").on(t.referredUserId),
}));

export const commissionLedger = pgTable("commission_ledger", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  agentId: text("agentId").references(() => referralAgents.id, { onDelete: "cascade" }).notNull(),
  conversionId: text("conversionId").references(() => referralConversions.id, { onDelete: "cascade" }).notNull(),
  periodMonth: text("periodMonth").notNull(),
  subscriptionAmountKopecks: integer("subscriptionAmountKopecks").notNull(),
  commissionAmountKopecks: integer("commissionAmountKopecks").notNull(),
  status: text("status").default("pending").notNull(),
  paidAt: timestamp("paidAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (t) => ({
  agentPeriodIdx: index("commission_ledger_agent_period_idx").on(t.agentId, t.periodMonth),
  statusIdx: index("commission_ledger_status_idx").on(t.status),
  conversionPeriodUnique: uniqueIndex("commission_ledger_conversion_period_unique").on(t.conversionId, t.periodMonth),
}));

// ─── End Referral System ───────────────────────────────────────────────────────

// ─── Sales CRM ─────────────────────────────────────────────────────────────────

export const cities = pgTable("cities", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: text("name").notNull(),
  region: text("region"),
  isActive: boolean("isActive").default(true).notNull(),
});

export const businessNiches = pgTable("business_niches", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: text("name").notNull(),
  icon: text("icon"), // emoji e.g. ☕ 🍽️ 💇 🛍️
});

export const crmBusinesses = pgTable("crm_businesses", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: text("name").notNull(),
  cityId: text("cityId").references(() => cities.id),
  nicheId: text("nicheId").references(() => businessNiches.id),
  address: text("address"),
  phone: text("phone"),
  email: text("email"),
  website: text("website"),
  contactName: text("contactName"),
  source: text("source").default("manual").notNull(), // 'manual', '2gis', 'avito', 'yandex'
  isAssigned: boolean("isAssigned").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (t) => ({
  cityNicheIdx: index("crm_businesses_city_niche_idx").on(t.cityId, t.nicheId),
  isAssignedIdx: index("crm_businesses_is_assigned_idx").on(t.isAssigned),
}));

export const leads = pgTable("leads", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  businessId: text("businessId").references(() => crmBusinesses.id, { onDelete: "cascade" }).notNull(),
  agentId: text("agentId").references(() => referralAgents.id, { onDelete: "cascade" }).notNull(),
  status: text("status").default("new").notNull(), // new, no_answer, in_progress, trial_sent, converted, rejected, invalid
  priority: integer("priority").default(2).notNull(), // 1=hot, 2=normal, 3=low
  nextCallbackAt: timestamp("nextCallbackAt"),
  convertedAt: timestamp("convertedAt"),
  convertedSubscriptionId: text("convertedSubscriptionId"),
  callAttempts: integer("callAttempts").default(0).notNull(),
  lastContactedAt: timestamp("lastContactedAt"),
  unreadEmailCount: integer("unreadEmailCount").default(0).notNull(),
  lastEmailAt: timestamp("lastEmailAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
}, (t) => ({
  agentStatusIdx: index("leads_agent_status_idx").on(t.agentId, t.status),
  agentCallbackIdx: index("leads_agent_callback_idx").on(t.agentId, t.nextCallbackAt),
  statusIdx: index("leads_status_idx").on(t.status),
}));

export const leadActivities = pgTable("lead_activities", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  leadId: text("leadId").references(() => leads.id, { onDelete: "cascade" }).notNull(),
  agentId: text("agentId").references(() => referralAgents.id).notNull(),
  type: text("type").notNull(), // call_attempt, call_connected, status_change, note, callback_scheduled, trial_sent, converted
  note: text("note"),
  previousStatus: text("previousStatus"),
  newStatus: text("newStatus"),
  callbackAt: timestamp("callbackAt"),
  emailSubject: text("emailSubject"),
  emailBodyText: text("emailBodyText"),
  emailFrom: text("emailFrom"),
  emailTo: text("emailTo"),
  emailMessageId: text("emailMessageId"),
  isRead: boolean("isRead").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (t) => ({
  leadIdx: index("lead_activities_lead_idx").on(t.leadId),
  agentCreatedIdx: index("lead_activities_agent_created_idx").on(t.agentId, t.createdAt),
  isReadIdx: index("lead_activities_is_read_idx").on(t.isRead),
}));

export const agentAssignments = pgTable("agent_assignments", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  agentId: text("agentId").references(() => referralAgents.id, { onDelete: "cascade" }).notNull(),
  cityId: text("cityId").references(() => cities.id),
  nicheId: text("nicheId").references(() => businessNiches.id),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (t) => ({
  agentCityNicheUnique: uniqueIndex("agent_assignments_unique").on(t.agentId, t.cityId, t.nicheId),
}));

// ─── End Sales CRM ─────────────────────────────────────────────────────────────

// RELATIONS
export const usersRelations = relations(users, ({ one, many }) => ({
  businesses: many(businesses),
  assignedLocation: one(locations, { fields: [users.assignedLocationId], references: [locations.id] }),
  blogPosts: many(blogPosts),
  legalAcceptanceEvents: many(legalAcceptanceEvents),
  platformAnnouncementProducts: many(platformAnnouncementProducts),
  announcementTemplates: many(announcementTemplates),
  announcementJingles: many(announcementJingles),
  announcementBulkJobs: many(announcementBulkJobs),
  locationPlaylistAssignments: many(locationPlaylistAssignments),
  trackReactions: many(trackReactions),
  supportConversations: many(supportConversations, { relationName: "support_conversation_owner" }),
  supportMessages: many(supportMessages),
  assignedSupportConversations: many(supportConversations, { relationName: "support_conversation_assignee" }),
}));

export const businessesRelations = relations(businesses, ({ one, many }) => ({
  user: one(users, { fields: [businesses.userId], references: [users.id] }),
  locations: many(locations),
  playlists: many(playlists),
  licenses: many(licenses),
  playLogs: many(playLogs),
  payments: many(payments),
  ttsCreditLots: many(ttsCreditLots),
  ttsUsageEvents: many(ttsUsageEvents),
  aiUsageEvents: many(aiUsageEvents),
  voiceActors: many(voiceActors),
  brandVoiceModels: many(brandVoiceModels),
  brandVoiceUsageEvents: many(brandVoiceUsageEvents),
  announcementAcquisitions: many(businessAnnouncementAcquisitions),
  announcementBulkJobs: many(announcementBulkJobs),
  locationPlaylistAssignments: many(locationPlaylistAssignments),
  waveSettings: one(waveSettings),
  supportConversations: many(supportConversations),
}));

export const locationsRelations = relations(locations, ({ one, many }) => ({
  business: one(businesses, { fields: [locations.businessId], references: [businesses.id] }),
  assignedUsers: many(users),
  bulkTargets: many(announcementBulkJobTargets),
  playlistAssignment: one(locationPlaylistAssignments, { fields: [locations.id], references: [locationPlaylistAssignments.locationId] }),
  playLogs: many(playLogs),
}));

export const tracksRelations = relations(tracks, ({ one, many }) => ({
  artist: one(artists, { fields: [tracks.artistId], references: [artists.id] }),
  album: one(albums, { fields: [tracks.albumId], references: [albums.id] }),
  business: one(businesses, { fields: [tracks.businessId], references: [businesses.id] }),
  playLogs: many(playLogs),
  reactions: many(trackReactions),
  playlistTracks: many(playlistTracks),
  bulkTargets: many(announcementBulkJobTargets),
  voiceAnnouncement: one(voiceAnnouncements, { fields: [tracks.id], references: [voiceAnnouncements.trackId] }),
  platformAnnouncementProduct: one(platformAnnouncementProducts, { fields: [tracks.id], references: [platformAnnouncementProducts.trackId] }),
  songOfTheWeek: one(songOfTheWeek, { fields: [tracks.id], references: [songOfTheWeek.trackId] }),
  downloadEvents: many(trackDownloadEvents),
}));

export const albumsRelations = relations(albums, ({ one, many }) => ({
  artist: one(artists, { fields: [albums.artistId], references: [artists.id] }),
  tracks: many(tracks),
}));

export const artistsRelations = relations(artists, ({ many }) => ({
  tracks: many(tracks),
  albums: many(albums),
}));

export const playlistsRelations = relations(playlists, ({ one, many }) => ({
  business: one(businesses, { fields: [playlists.businessId], references: [businesses.id] }),
  tracks: many(playlistTracks),
  bulkTargets: many(announcementBulkJobTargets),
  locationAssignments: many(locationPlaylistAssignments),
}));

export const playlistTracksRelations = relations(playlistTracks, ({ one }) => ({
  playlist: one(playlists, { fields: [playlistTracks.playlistId], references: [playlists.id] }),
  track: one(tracks, { fields: [playlistTracks.trackId], references: [tracks.id] }),
}));

export const playLogsRelations = relations(playLogs, ({ one }) => ({
  location: one(locations, { fields: [playLogs.locationId], references: [locations.id] }),
  business: one(businesses, { fields: [playLogs.businessId], references: [businesses.id] }),
  track: one(tracks, { fields: [playLogs.trackId], references: [tracks.id] }),
}));

export const songOfTheWeekRelations = relations(songOfTheWeek, ({ one, many }) => ({
  track: one(tracks, { fields: [songOfTheWeek.trackId], references: [tracks.id] }),
  downloadEvents: many(trackDownloadEvents),
}));

export const trackDownloadEventsRelations = relations(trackDownloadEvents, ({ one }) => ({
  track: one(tracks, { fields: [trackDownloadEvents.trackId], references: [tracks.id] }),
  songOfWeek: one(songOfTheWeek, { fields: [trackDownloadEvents.songOfWeekId], references: [songOfTheWeek.id] }),
}));

export const waveSettingsRelations = relations(waveSettings, ({ one }) => ({
  business: one(businesses, { fields: [waveSettings.businessId], references: [businesses.id] }),
}));

// Track Skips Table for Analytics
export const trackSkips = pgTable("track_skips", {
  id: serial("id").primaryKey(),
  trackId: text("trackId").references(() => tracks.id, { onDelete: "cascade" }).notNull(),
  userId: text("userId").references(() => users.id, { onDelete: "set null" }),
  businessId: text("businessId").references(() => businesses.id, { onDelete: "set null" }),
  locationId: text("locationId").references(() => locations.id, { onDelete: "set null" }),
  skippedAt: timestamp("skippedAt").defaultNow().notNull(),
  playedAt: timestamp("playedAt"),
  device: varchar("device", { length: 64 }),
  reason: varchar("reason", { length: 128 }),
}, (t) => ({
  skippedAtIdx: index("idx_track_skips_skipped_at").on(t.skippedAt),
  trackIdIdx: index("idx_track_skips_track_id").on(t.trackId),
  businessIdIdx: index("idx_track_skips_business_id").on(t.businessId),
  locationIdIdx: index("idx_track_skips_location_id").on(t.locationId),
}));

// Demo Requests Table
export const demoRequests = pgTable("demo_requests", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: text("name").notNull(),
  email: text("email").notNull(),
  phone: text("phone"),
  company: text("company"),
  interest: text("interest").notNull(), // Announcements, Music, Workflow, etc.
  message: text("message"),
  status: demoRequestStatusEnum("status").default("PENDING").notNull(),
  consentAccepted: boolean("consentAccepted").default(false).notNull(),
  consentAcceptedAt: timestamp("consentAcceptedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
}, (t) => ({
  emailIdx: index("idx_demo_requests_email").on(t.email),
  statusIdx: index("idx_demo_requests_status").on(t.status),
}));

// Announcement Play Logs Table
export const announcementPlayLogs = pgTable("announcement_play_logs", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  announcementId: text("announcementId").references(() => voiceAnnouncements.id, { onDelete: "cascade" }).notNull(),
  trackId: text("trackId").references(() => tracks.id, { onDelete: "cascade" }).notNull(),
  businessId: text("businessId").references(() => businesses.id, { onDelete: "cascade" }).notNull(),
  locationId: text("locationId").references(() => locations.id, { onDelete: "set null" }),
  wasSkipped: boolean("wasSkipped").default(false).notNull(),
  listenDurationSec: integer("listenDurationSec").default(0).notNull(), // seconds actually heard
  playedAt: timestamp("playedAt").defaultNow().notNull(),
}, (t) => ({
  businessPlayedIdx: index("announcement_play_logs_business_played_idx").on(t.businessId, t.playedAt),
  announcementPlayedIdx: index("announcement_play_logs_announcement_played_idx").on(t.announcementId, t.playedAt),
  trackPlayedIdx: index("announcement_play_logs_track_played_idx").on(t.trackId, t.playedAt),
}));

export const announcementPlayLogsRelations = relations(announcementPlayLogs, ({ one }) => ({
  announcement: one(voiceAnnouncements, { fields: [announcementPlayLogs.announcementId], references: [voiceAnnouncements.id] }),
  track: one(tracks, { fields: [announcementPlayLogs.trackId], references: [tracks.id] }),
  business: one(businesses, { fields: [announcementPlayLogs.businessId], references: [businesses.id] }),
  location: one(locations, { fields: [announcementPlayLogs.locationId], references: [locations.id] }),
}));

export const trackSkipsRelations = relations(trackSkips, ({ one }) => ({
  track: one(tracks, { fields: [trackSkips.trackId], references: [tracks.id] }),
  user: one(users, { fields: [trackSkips.userId], references: [users.id] }),
  business: one(businesses, { fields: [trackSkips.businessId], references: [businesses.id] }),
  location: one(locations, { fields: [trackSkips.locationId], references: [locations.id] }),
}));

export const supportConversationsRelations = relations(supportConversations, ({ one, many }) => ({
  user: one(users, { relationName: "support_conversation_owner", fields: [supportConversations.userId], references: [users.id] }),
  business: one(businesses, { fields: [supportConversations.businessId], references: [businesses.id] }),
  assignedToUser: one(users, { relationName: "support_conversation_assignee", fields: [supportConversations.assignedToUserId], references: [users.id] }),
  messages: many(supportMessages),
}));

export const supportMessagesRelations = relations(supportMessages, ({ one, many }) => ({
  conversation: one(supportConversations, { fields: [supportMessages.conversationId], references: [supportConversations.id] }),
  senderUser: one(users, { fields: [supportMessages.senderUserId], references: [users.id] }),
  deliveries: many(supportMessageDeliveries),
}));

export const supportMessageDeliveriesRelations = relations(supportMessageDeliveries, ({ one }) => ({
  message: one(supportMessages, { fields: [supportMessageDeliveries.messageId], references: [supportMessages.id] }),
}));

export const trackReactionsRelations = relations(trackReactions, ({ one }) => ({

  user: one(users, { fields: [trackReactions.userId], references: [users.id] }),
  track: one(tracks, { fields: [trackReactions.trackId], references: [tracks.id] }),
}));

export const licensesRelations = relations(licenses, ({ one }) => ({
  business: one(businesses, { fields: [licenses.businessId], references: [businesses.id] }),
}));

export const legalAcceptanceEventsRelations = relations(legalAcceptanceEvents, ({ one }) => ({
  user: one(users, { fields: [legalAcceptanceEvents.userId], references: [users.id] }),
}));

export const blogCategoriesRelations = relations(blogCategories, ({ many }) => ({
  posts: many(blogPosts),
}));

export const blogPostsRelations = relations(blogPosts, ({ one, many }) => ({
  category: one(blogCategories, { fields: [blogPosts.categoryId], references: [blogCategories.id] }),
  author: one(users, { fields: [blogPosts.authorId], references: [users.id] }),
  tags: many(blogPostTags),
}));

export const blogPostTagsRelations = relations(blogPostTags, ({ one }) => ({
  post: one(blogPosts, { fields: [blogPostTags.postId], references: [blogPosts.id] }),
}));

export const paymentsRelations = relations(payments, ({ one }) => ({
  business: one(businesses, { fields: [payments.businessId], references: [businesses.id] }),
}));
export const voiceAnnouncementsRelations = relations(voiceAnnouncements, ({ one, many }) => ({
  business: one(businesses, { fields: [voiceAnnouncements.businessId], references: [businesses.id] }),
  track: one(tracks, { fields: [voiceAnnouncements.trackId], references: [tracks.id] }),
  platformAnnouncement: one(platformAnnouncementProducts, { fields: [voiceAnnouncements.platformAnnouncementId], references: [platformAnnouncementProducts.id] }),
  brandVoiceModel: one(brandVoiceModels, { fields: [voiceAnnouncements.brandVoiceModelId], references: [brandVoiceModels.id] }),
  generatedByBulkJobs: many(announcementBulkJobs),
  bulkTargets: many(announcementBulkJobTargets),
  acquisitions: many(businessAnnouncementAcquisitions),
  brandVoiceUsageEvents: many(brandVoiceUsageEvents),
}));

export const announcementTemplatesRelations = relations(announcementTemplates, ({ one }) => ({
  createdByUser: one(users, { fields: [announcementTemplates.createdByUserId], references: [users.id] }),
}));

export const announcementJinglesRelations = relations(announcementJingles, ({ one }) => ({
  createdByUser: one(users, { fields: [announcementJingles.createdByUserId], references: [users.id] }),
}));

export const announcementBulkJobsRelations = relations(announcementBulkJobs, ({ one, many }) => ({
  business: one(businesses, { fields: [announcementBulkJobs.businessId], references: [businesses.id] }),
  createdByUser: one(users, { fields: [announcementBulkJobs.createdByUserId], references: [users.id] }),
  generatedAnnouncement: one(voiceAnnouncements, { fields: [announcementBulkJobs.generatedAnnouncementId], references: [voiceAnnouncements.id] }),
  jingle: one(announcementJingles, { fields: [announcementBulkJobs.jingleId], references: [announcementJingles.id] }),
  targets: many(announcementBulkJobTargets),
}));

export const announcementBulkJobTargetsRelations = relations(announcementBulkJobTargets, ({ one }) => ({
  job: one(announcementBulkJobs, { fields: [announcementBulkJobTargets.jobId], references: [announcementBulkJobs.id] }),
  location: one(locations, { fields: [announcementBulkJobTargets.locationId], references: [locations.id] }),
  playlist: one(playlists, { fields: [announcementBulkJobTargets.playlistId], references: [playlists.id] }),
  announcement: one(voiceAnnouncements, { fields: [announcementBulkJobTargets.announcementId], references: [voiceAnnouncements.id] }),
  track: one(tracks, { fields: [announcementBulkJobTargets.trackId], references: [tracks.id] }),
}));

export const locationPlaylistAssignmentsRelations = relations(locationPlaylistAssignments, ({ one }) => ({
  business: one(businesses, { fields: [locationPlaylistAssignments.businessId], references: [businesses.id] }),
  location: one(locations, { fields: [locationPlaylistAssignments.locationId], references: [locations.id] }),
  playlist: one(playlists, { fields: [locationPlaylistAssignments.playlistId], references: [playlists.id] }),
  updatedByUser: one(users, { fields: [locationPlaylistAssignments.updatedByUserId], references: [users.id] }),
}));

export const platformAnnouncementProductsRelations = relations(platformAnnouncementProducts, ({ one, many }) => ({
  track: one(tracks, { fields: [platformAnnouncementProducts.trackId], references: [tracks.id] }),
  createdByUser: one(users, { fields: [platformAnnouncementProducts.createdByUserId], references: [users.id] }),
  acquisitions: many(businessAnnouncementAcquisitions),
  importedAnnouncements: many(voiceAnnouncements),
}));

export const businessAnnouncementAcquisitionsRelations = relations(businessAnnouncementAcquisitions, ({ one }) => ({
  business: one(businesses, { fields: [businessAnnouncementAcquisitions.businessId], references: [businesses.id] }),
  platformAnnouncement: one(platformAnnouncementProducts, { fields: [businessAnnouncementAcquisitions.platformAnnouncementId], references: [platformAnnouncementProducts.id] }),
  payment: one(payments, { fields: [businessAnnouncementAcquisitions.paymentId], references: [payments.id] }),
  importedAnnouncement: one(voiceAnnouncements, { fields: [businessAnnouncementAcquisitions.importedAnnouncementId], references: [voiceAnnouncements.id] }),
}));

export const ttsCreditLotsRelations = relations(ttsCreditLots, ({ one }) => ({
  business: one(businesses, { fields: [ttsCreditLots.businessId], references: [businesses.id] }),
  payment: one(payments, { fields: [ttsCreditLots.paymentId], references: [payments.id] }),
}));

export const ttsUsageEventsRelations = relations(ttsUsageEvents, ({ one }) => ({
  business: one(businesses, { fields: [ttsUsageEvents.businessId], references: [businesses.id] }),
  announcement: one(voiceAnnouncements, { fields: [ttsUsageEvents.announcementId], references: [voiceAnnouncements.id] }),
}));

export const voiceActorsRelations = relations(voiceActors, ({ one, many }) => ({
  business: one(businesses, { fields: [voiceActors.businessId], references: [businesses.id] }),
  models: many(brandVoiceModels),
  samples: many(voiceSamples),
}));

export const brandVoiceModelsRelations = relations(brandVoiceModels, ({ one, many }) => ({
  business: one(businesses, { fields: [brandVoiceModels.businessId], references: [businesses.id] }),
  actor: one(voiceActors, { fields: [brandVoiceModels.actorId], references: [voiceActors.id] }),
  setupPayment: one(payments, { fields: [brandVoiceModels.setupPaymentId], references: [payments.id] }),
  samples: many(voiceSamples),
  announcements: many(voiceAnnouncements),
  usageEvents: many(brandVoiceUsageEvents),
}));

export const voiceSamplesRelations = relations(voiceSamples, ({ one }) => ({
  actor: one(voiceActors, { fields: [voiceSamples.actorId], references: [voiceActors.id] }),
  model: one(brandVoiceModels, { fields: [voiceSamples.modelId], references: [brandVoiceModels.id] }),
}));

export const brandVoiceUsageEventsRelations = relations(brandVoiceUsageEvents, ({ one }) => ({
  business: one(businesses, { fields: [brandVoiceUsageEvents.businessId], references: [businesses.id] }),
  model: one(brandVoiceModels, { fields: [brandVoiceUsageEvents.modelId], references: [brandVoiceModels.id] }),
  announcement: one(voiceAnnouncements, { fields: [brandVoiceUsageEvents.announcementId], references: [voiceAnnouncements.id] }),
}));

export const referralAgentsRelations = relations(referralAgents, ({ one, many }) => ({
  user: one(users, { fields: [referralAgents.userId], references: [users.id] }),
  clicks: many(referralClicks),
  conversions: many(referralConversions),
  commissions: many(commissionLedger),
  leads: many(leads),
  leadActivities: many(leadActivities),
  agentAssignments: many(agentAssignments),
}));

export const referralClicksRelations = relations(referralClicks, ({ one }) => ({
  agent: one(referralAgents, { fields: [referralClicks.agentId], references: [referralAgents.id] }),
  convertedUser: one(users, { fields: [referralClicks.convertedUserId], references: [users.id] }),
}));

export const referralConversionsRelations = relations(referralConversions, ({ one, many }) => ({
  agent: one(referralAgents, { fields: [referralConversions.agentId], references: [referralAgents.id] }),
  referredUser: one(users, { fields: [referralConversions.referredUserId], references: [users.id] }),
  business: one(businesses, { fields: [referralConversions.businessId], references: [businesses.id] }),
  commissions: many(commissionLedger),
}));

export const commissionLedgerRelations = relations(commissionLedger, ({ one }) => ({
  agent: one(referralAgents, { fields: [commissionLedger.agentId], references: [referralAgents.id] }),
  conversion: one(referralConversions, { fields: [commissionLedger.conversionId], references: [referralConversions.id] }),
}));

// ─── CRM Relations ─────────────────────────────────────────────────────────────

export const citiesRelations = relations(cities, ({ many }) => ({
  crmBusinesses: many(crmBusinesses),
  agentAssignments: many(agentAssignments),
}));

export const businessNichesRelations = relations(businessNiches, ({ many }) => ({
  crmBusinesses: many(crmBusinesses),
  agentAssignments: many(agentAssignments),
}));

export const crmBusinessesRelations = relations(crmBusinesses, ({ one, many }) => ({
  city: one(cities, { fields: [crmBusinesses.cityId], references: [cities.id] }),
  niche: one(businessNiches, { fields: [crmBusinesses.nicheId], references: [businessNiches.id] }),
  leads: many(leads),
}));

export const leadsRelations = relations(leads, ({ one, many }) => ({
  business: one(crmBusinesses, { fields: [leads.businessId], references: [crmBusinesses.id] }),
  agent: one(referralAgents, { fields: [leads.agentId], references: [referralAgents.id] }),
  activities: many(leadActivities),
}));

export const leadActivitiesRelations = relations(leadActivities, ({ one }) => ({
  lead: one(leads, { fields: [leadActivities.leadId], references: [leads.id] }),
  agent: one(referralAgents, { fields: [leadActivities.agentId], references: [referralAgents.id] }),
}));

export const agentAssignmentsRelations = relations(agentAssignments, ({ one }) => ({
  agent: one(referralAgents, { fields: [agentAssignments.agentId], references: [referralAgents.id] }),
  city: one(cities, { fields: [agentAssignments.cityId], references: [cities.id] }),
  niche: one(businessNiches, { fields: [agentAssignments.nicheId], references: [businessNiches.id] }),
}));

// ─── Platform Settings (single-row config) ────────────────────────────────────

export const platformSettings = pgTable("platform_settings", {
  id: text("id").primaryKey().default("singleton"),
  // Subscription tier prices (kopeks)
  tierBusinessPrice: integer("tierBusinessPrice").default(149000).notNull(),
  tierContentPrice: integer("tierContentPrice").default(179000).notNull(),
  tierBusinessProPrice: integer("tierBusinessProPrice").default(249000).notNull(),
  tierBusinessPlusPrice: integer("tierBusinessPlusPrice").default(499000).notNull(),
  // Fee & tax settings
  paymentProcessingFeePercent: doublePrecision("paymentProcessingFeePercent").default(2.5).notNull(),
  taxRatePercent: doublePrecision("taxRatePercent").default(6.0).notNull(),
  ambassadorCommissionPercent: doublePrecision("ambassadorCommissionPercent").default(30.0).notNull(),
  minimumPayoutThresholdKopeks: integer("minimumPayoutThresholdKopeks").default(50000).notNull(),
  payoutDay: text("payoutDay").default("friday").notNull(),
  // Infrastructure fixed costs (kopeks/month)
  infrastructureCostKopeks: integer("infrastructureCostKopeks").default(0).notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdateFn(() => new Date()),
});

export const platformSettingsAuditLog = pgTable("platform_settings_audit_log", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  adminUserId: text("adminUserId").references(() => users.id, { onDelete: "set null" }),
  field: text("field").notNull(),
  oldValue: text("oldValue").notNull(),
  newValue: text("newValue").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (t) => ({
  adminUserIdx: index("platform_settings_audit_log_admin_user_idx").on(t.adminUserId),
  createdAtIdx: index("platform_settings_audit_log_created_at_idx").on(t.createdAt),
}));

export const platformSettingsAuditLogRelations = relations(platformSettingsAuditLog, ({ one }) => ({
  adminUser: one(users, { fields: [platformSettingsAuditLog.adminUserId], references: [users.id] }),
}));
