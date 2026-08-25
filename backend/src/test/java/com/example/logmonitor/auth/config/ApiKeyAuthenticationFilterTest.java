package com.example.logmonitor.auth.config;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.example.logmonitor.apikey.application.ApiKeyService;
import com.example.logmonitor.apikey.config.ApiKeyProperties;
import com.example.logmonitor.apikey.domain.ApiKey;
import com.example.logmonitor.common.RateLimiterService;
import com.example.logmonitor.project.domain.Project;
import com.example.logmonitor.project.domain.ProjectRepository;
import jakarta.servlet.FilterChain;
import java.util.Optional;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class ApiKeyAuthenticationFilterTest {

    private ApiKeyService apiKeyService;
    private ApiKeyProperties properties;
    private ProjectRepository projectRepository;
    private ApiKeyAuthenticationFilter filter;
    private FilterChain filterChain;

    @BeforeEach
    void setUp() {
        apiKeyService = mock(ApiKeyService.class);
        projectRepository = mock(ProjectRepository.class);
        properties = new ApiKeyProperties();
        properties.setBurstCapacity(1);
        properties.setRequestsPerSecond(1);
        filter =
                new ApiKeyAuthenticationFilter(
                        apiKeyService, properties, new RateLimiterService(), projectRepository);
        filterChain = mock(FilterChain.class);

        ApiKey key =
                new ApiKey(
                        "project-a", "ingestion", "ak_filter", "hash", "last", "org-1", "user-1");
        key.setId("key-filter");
        when(apiKeyService.validateApiKey("raw-key")).thenReturn(Optional.of(key));
        when(projectRepository.findById("project-a"))
                .thenReturn(
                        Optional.of(new Project("project-a", "org-1", "project-a", "Project A")));
    }

    @AfterEach
    void clearContext() {
        org.springframework.security.core.context.SecurityContextHolder.clearContext();
    }

    @Test
    void returns429AfterPerKeyBurstIsConsumed() throws Exception {
        MockHttpServletRequest firstRequest = request();
        MockHttpServletResponse firstResponse = new MockHttpServletResponse();
        filter.doFilter(firstRequest, firstResponse, filterChain);
        assertEquals(200, firstResponse.getStatus());

        org.springframework.security.core.context.SecurityContextHolder.clearContext();
        MockHttpServletResponse secondResponse = new MockHttpServletResponse();
        filter.doFilter(request(), secondResponse, filterChain);

        assertEquals(429, secondResponse.getStatus());
        assertEquals("1", secondResponse.getHeader("Retry-After"));
        verify(filterChain, times(1)).doFilter(any(), any());
    }

    @Test
    void rejectsKeyWhenItsProjectNoLongerExists() throws Exception {
        when(projectRepository.findById("project-a")).thenReturn(Optional.empty());

        MockHttpServletResponse response = new MockHttpServletResponse();
        filter.doFilter(request(), response, filterChain);

        assertEquals(401, response.getStatus());
        verify(filterChain, never()).doFilter(any(), any());
    }

    @Test
    void rejectsKeyWhoseOrganizationScopeDoesNotMatchProject() throws Exception {
        when(projectRepository.findById("project-a"))
                .thenReturn(
                        Optional.of(
                                new Project("project-a", "other-org", "project-a", "Project A")));

        MockHttpServletResponse response = new MockHttpServletResponse();
        filter.doFilter(request(), response, filterChain);

        assertEquals(401, response.getStatus());
        verify(filterChain, never()).doFilter(any(), any());
    }

    private MockHttpServletRequest request() {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", "/api/v1/ingest/logs");
        request.addHeader("X-API-Key", "raw-key");
        return request;
    }
}
