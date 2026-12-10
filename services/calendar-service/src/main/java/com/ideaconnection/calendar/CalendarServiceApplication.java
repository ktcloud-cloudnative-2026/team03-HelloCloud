package com.ideaconnection.calendar;

import com.ideaconnection.common.security.OrganizationMembershipClient;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;
import tools.jackson.databind.ObjectMapper;

@org.springframework.scheduling.annotation.EnableScheduling
@SpringBootApplication
public class CalendarServiceApplication {

  public static void main(String[] args) {
    SpringApplication.run(CalendarServiceApplication.class, args);
  }

  @Bean
  OrganizationMembershipClient membershipClient(
      @Value("${organization-service-url}") String url, ObjectMapper mapper) {
    return new OrganizationMembershipClient(url, mapper);
  }
}
