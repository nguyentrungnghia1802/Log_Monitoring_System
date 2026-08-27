package com.example.logmonitor.livetail.application;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.example.logmonitor.auth.application.JwtService;
import com.example.logmonitor.ingestion.domain.LogEvent;
import com.example.logmonitor.lifecycle.GracefulShutdownCoordinator;
import com.example.logmonitor.livetail.config.LiveTailProperties;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.messaging.Message;
import org.springframework.messaging.MessagingException;
import org.springframework.messaging.core.MessagePostProcessor;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.messaging.support.MessageBuilder;

class LiveTailPublisherTest {

    private SimpMessagingTemplate messagingTemplate;
    private LiveTailSubscriptionRegistry registry;
    private SimpleMeterRegistry meterRegistry;
    private LiveTailPublisher publisher;

    @BeforeEach
    void setUp() {
        LiveTailProperties properties = new LiveTailProperties();
        GracefulShutdownCoordinator shutdownCoordinator = mock(GracefulShutdownCoordinator.class);
        when(shutdownCoordinator.isAcceptingTraffic()).thenReturn(true);
        registry =
                new LiveTailSubscriptionRegistry(
                        properties, new SimpleMeterRegistry(), shutdownCoordinator);
        registry.registerSession(
                "session-1",
                new JwtService.UserPrincipal("user-1", "operator", "org-1"),
                "10.0.0.1");
        registry.registerSubscription(
                "session-1",
                "sub-1",
                "project-a",
                LiveTailSubscriptionRegistry.filter("ERROR", "payments", "production"));
        messagingTemplate = mock(SimpMessagingTemplate.class);
        meterRegistry = new SimpleMeterRegistry();
        publisher = new LiveTailPublisher(messagingTemplate, registry, properties, meterRegistry);
    }

    @Test
    void sendsOnlyMatchingEventsToTheOwningSessionQueue() {
        LogEvent matching = event("project-a", "ERROR", "payments", "production");
        LogEvent filtered = event("project-a", "INFO", "payments", "production");

        publisher.publish(List.of(matching, filtered));

        verify(messagingTemplate)
                .convertAndSendToUser(
                        eq("user-1"),
                        eq("/queue/projects/project-a/livetail"),
                        eq(matching),
                        any(MessagePostProcessor.class));
        assertEquals(1.0, meterRegistry.counter("livetail.events.sent").count());
        assertEquals(0.0, meterRegistry.counter("livetail.events.dropped").count());
        assertEquals(1, meterRegistry.timer("livetail.delivery.duration").count());
    }

    @Test
    void countsOutboundFailureAsDroppedEvent() {
        doThrow(new MessagingException("outbound queue full"))
                .when(messagingTemplate)
                .convertAndSendToUser(
                        anyString(), anyString(), any(), any(MessagePostProcessor.class));

        publisher.publish(List.of(event("project-a", "ERROR", "payments", "production")));

        assertEquals(0.0, meterRegistry.counter("livetail.events.sent").count());
        assertEquals(1.0, meterRegistry.counter("livetail.events.dropped").count());
        assertEquals(0, meterRegistry.timer("livetail.delivery.duration").count());
    }

    @Test
    void targetsSessionWhenConstructingUserDestinationHeaders() {
        publisher.publish(List.of(event("project-a", "ERROR", "payments", "production")));

        var postProcessorCaptor = org.mockito.ArgumentCaptor.forClass(MessagePostProcessor.class);
        verify(messagingTemplate)
                .convertAndSendToUser(
                        eq("user-1"),
                        eq("/queue/projects/project-a/livetail"),
                        any(LogEvent.class),
                        postProcessorCaptor.capture());
        Message<?> processed =
                postProcessorCaptor
                        .getValue()
                        .postProcessMessage(MessageBuilder.withPayload("payload").build());
        assertEquals("session-1", processed.getHeaders().get("simpSessionId"));
    }

    private LogEvent event(String projectId, String level, String service, String environment) {
        Instant now = Instant.now();
        return new LogEvent(
                "event-1",
                now,
                level,
                service,
                environment,
                "LOG",
                "message",
                null,
                null,
                null,
                Map.of(),
                Map.of(),
                now,
                now.plusSeconds(3600),
                "org-1",
                projectId,
                "key-1",
                null);
    }
}
