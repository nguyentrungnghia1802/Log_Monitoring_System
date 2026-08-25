package com.example.logmonitor.ingestion.api;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.example.logmonitor.project.domain.Project;
import com.example.logmonitor.project.domain.ProjectRepository;
import java.util.stream.IntStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest
@ActiveProfiles("test")
@AutoConfigureMockMvc
class BatchIngestionControllerTest {

    @Autowired private MockMvc mockMvc;

    @Autowired private com.example.logmonitor.apikey.application.ApiKeyService apiKeyService;

    @Autowired private ProjectRepository projectRepository;

    private String apiKey;

    @BeforeEach
    void setUpApiKey() {
        projectRepository.save(
                new Project("demo-project", "demo-org", "demo-project", "Demo Project"));
        apiKey = apiKeyService.createApiKey("demo-project", "test-ingestion").rawApiKey();
    }

    @Test
    void acceptsBatchOfLogEventsWithApiKey() throws Exception {
        mockMvc.perform(
                        post("/api/v1/ingest/logs/batch")
                                .header("X-API-Key", apiKey)
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(
                                        """
                        {
                          "events": [
                            {
                              "timestamp": "2026-07-30T10:15:12.123Z",
                              "level": "ERROR",
                              "service": "queue-service",
                              "environment": "production",
                              "eventType": "QUEUE_CREATE_FAILED",
                              "message": "Failed to create queue"
                            },
                            {
                              "timestamp": "2026-07-30T10:15:13.123Z",
                              "level": "WARN",
                              "service": "queue-service",
                              "environment": "production",
                              "eventType": "QUEUE_RETRY",
                              "message": "Retrying queue operation"
                            }
                          ]
                        }
                        """))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.accepted").value(true))
                .andExpect(jsonPath("$.acceptedCount").value(2));
    }

    @Test
    void rejectsBatchThatExceedsTheConfiguredEventCount() throws Exception {
        String events =
                IntStream.range(0, 501)
                        .mapToObj(
                                index ->
                                        "{\"level\":\"INFO\",\"service\":\"batch-service\",\"environment\":\"test\",\"eventType\":\"BATCH\",\"message\":\"event-"
                                                + index
                                                + "\"}")
                        .collect(java.util.stream.Collectors.joining(","));

        mockMvc.perform(
                        post("/api/v1/ingest/logs/batch")
                                .header("X-API-Key", apiKey)
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("{\"events\":[" + events + "]}"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.accepted").value(false))
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"));
    }
}
