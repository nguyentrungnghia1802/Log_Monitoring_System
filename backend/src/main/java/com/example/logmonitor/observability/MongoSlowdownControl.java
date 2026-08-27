package com.example.logmonitor.observability;

import java.util.concurrent.atomic.AtomicLong;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.stereotype.Component;

/**
 * Process-local, local-profile-only control used by the persistence slowdown drill.
 *
 * <p>The default is disabled. Production profiles intentionally ignore the similarly named property
 * so a test setting cannot add latency to a production process.
 */
@Component
public class MongoSlowdownControl {

    private static final long MAX_DELAY_MS = 30_000;

    private final AtomicLong artificialInsertDelayMs;

    @Autowired
    public MongoSlowdownControl(Environment environment) {
        long configuredDelayMs =
                environment.acceptsProfiles(Profiles.of("local"))
                        ? environment.getProperty(
                                "mongodb.artificial-insert-delay-ms", Long.class, 0L)
                        : 0L;
        this.artificialInsertDelayMs = new AtomicLong(clamp(configuredDelayMs));
    }

    public MongoSlowdownControl(long initialDelayMs) {
        this.artificialInsertDelayMs = new AtomicLong(clamp(initialDelayMs));
    }

    public long setArtificialInsertDelayMs(long delayMs) {
        long effectiveDelayMs = clamp(delayMs);
        artificialInsertDelayMs.set(effectiveDelayMs);
        return effectiveDelayMs;
    }

    public long getArtificialInsertDelayMs() {
        return artificialInsertDelayMs.get();
    }

    private long clamp(long delayMs) {
        return Math.max(0, Math.min(MAX_DELAY_MS, delayMs));
    }
}
