package com.example.logmonitor.config;

import com.mongodb.ConnectionString;
import com.mongodb.MongoClientSettings;
import com.mongodb.client.MongoClient;
import com.mongodb.client.MongoClients;
import java.util.concurrent.TimeUnit;
import org.bson.Document;
import org.springframework.context.ApplicationContextInitializer;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;

/**
 * Removes the pre-TTL auth-session index before Spring Data creates the equivalent index with
 * expiry semantics during application bootstrap.
 */
public final class MongoLegacyIndexMigration
        implements ApplicationContextInitializer<ConfigurableApplicationContext> {

    private static final String AUTH_SESSIONS_COLLECTION = "auth_sessions";
    private static final String EXPIRES_AT_INDEX = "expiresAt";

    @Override
    public void initialize(ConfigurableApplicationContext applicationContext) {
        Environment environment = applicationContext.getEnvironment();
        if (environment.acceptsProfiles(Profiles.of("test"))) {
            return;
        }
        String mongoUri = environment.getProperty("spring.data.mongodb.uri");
        if (mongoUri == null || mongoUri.isBlank()) {
            return;
        }

        migrate(mongoUri);
    }

    private void migrate(String mongoUri) {
        ConnectionString connectionString = new ConnectionString(mongoUri);
        if (connectionString.getDatabase() == null || connectionString.getDatabase().isBlank()) {
            return;
        }

        MongoClientSettings settings =
                MongoClientSettings.builder()
                        .applyConnectionString(connectionString)
                        .applyToClusterSettings(
                                cluster -> cluster.serverSelectionTimeout(5, TimeUnit.SECONDS))
                        .build();
        try (MongoClient client = MongoClients.create(settings)) {
            for (Document index :
                    client.getDatabase(connectionString.getDatabase())
                            .getCollection(AUTH_SESSIONS_COLLECTION)
                            .listIndexes()) {
                if (EXPIRES_AT_INDEX.equals(index.getString("name")) && !hasZeroTtl(index)) {
                    client.getDatabase(connectionString.getDatabase())
                            .getCollection(AUTH_SESSIONS_COLLECTION)
                            .dropIndex(EXPIRES_AT_INDEX);
                }
            }
        }
    }

    private boolean hasZeroTtl(Document index) {
        Object expireAfterSeconds = index.get("expireAfterSeconds");
        return expireAfterSeconds instanceof Number
                && ((Number) expireAfterSeconds).longValue() == 0L;
    }
}
