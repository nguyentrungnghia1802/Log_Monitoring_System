package com.example.logmonitor.auth.config;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.cors.CorsConfiguration;

class SecurityConfigCorsTest {

    @Test
    void productionUsesExplicitConfiguredOrigin() {
        MockEnvironment environment = productionEnvironment();
        environment.setProperty("security.cors.allowed-origins", "https://monitoring.example.com");

        CorsConfiguration configuration = corsConfiguration(environment);

        assertThat(configuration.getAllowedOrigins())
                .containsExactly("https://monitoring.example.com");
        assertThat(configuration.getAllowedOriginPatterns()).isNullOrEmpty();
    }

    @Test
    void productionDoesNotFallBackToLocalhostPatterns() {
        CorsConfiguration configuration = corsConfiguration(productionEnvironment());

        assertThat(configuration.getAllowedOrigins()).isEmpty();
        assertThat(configuration.getAllowedOriginPatterns()).isNullOrEmpty();
    }

    @Test
    void nonProductionKeepsLocalDevelopmentPatterns() {
        CorsConfiguration configuration = corsConfiguration(new MockEnvironment());

        assertThat(configuration.getAllowedOriginPatterns())
                .containsExactlyInAnyOrder("http://localhost:*", "http://127.0.0.1:*");
    }

    private static MockEnvironment productionEnvironment() {
        MockEnvironment environment = new MockEnvironment();
        environment.setActiveProfiles("production");
        return environment;
    }

    private static CorsConfiguration corsConfiguration(MockEnvironment environment) {
        SecurityConfig securityConfig = new SecurityConfig(null, null, null, environment);
        return securityConfig
                .corsConfigurationSource()
                .getCorsConfiguration(new MockHttpServletRequest());
    }
}
