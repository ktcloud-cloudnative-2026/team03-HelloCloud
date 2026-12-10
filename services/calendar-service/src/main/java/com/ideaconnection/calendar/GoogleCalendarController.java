package com.ideaconnection.calendar;

import com.ideaconnection.common.security.CurrentUser;
import java.net.URI;
import java.util.Map;
import java.util.UUID;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.bind.annotation.*;

@RestController
class GoogleCalendarController {
  static final String PATH = "/api/calendars/me/google-calendar";
  static final String CALLBACK = PATH + "/callback";
  private final GoogleCalendarSync sync;

  GoogleCalendarController(GoogleCalendarSync sync) {
    this.sync = sync;
  }

  @GetMapping(PATH)
  Map<String, Boolean> status(CurrentUser user) {
    return Map.of("connected", sync.connected(user.id()), "available", sync.configured());
  }

  @PostMapping(PATH)
  Map<String, String> authorize(CurrentUser user) {
    return Map.of("authorizationUrl", sync.authorize(user.id()));
  }

  @GetMapping(CALLBACK)
  ResponseEntity<Void> callback(@RequestParam UUID state, @RequestParam String code) {
    sync.connect(state, code);
    return ResponseEntity.status(HttpStatus.FOUND).location(URI.create("/")).build();
  }

  @DeleteMapping(PATH)
  @ResponseStatus(HttpStatus.NO_CONTENT)
  void disconnect(CurrentUser user) {
    sync.disconnect(user.id());
  }

  @Configuration
  static class Security {
    @Bean
    @Order(1)
    SecurityFilterChain googleCalendarCallback(HttpSecurity http) throws Exception {
      return http.securityMatcher(CALLBACK)
          .csrf(AbstractHttpConfigurer::disable)
          .sessionManagement(
              session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
          .authorizeHttpRequests(requests -> requests.anyRequest().permitAll())
          .build();
    }
  }
}
