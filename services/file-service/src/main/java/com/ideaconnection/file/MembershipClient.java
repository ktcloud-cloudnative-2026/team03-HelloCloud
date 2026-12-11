package com.ideaconnection.file;

import com.ideaconnection.common.security.OrganizationMembershipClient;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

@Component
class MembershipClient extends OrganizationMembershipClient {

  MembershipClient(
      @Value("${file.user-service-url}") String baseUrl,
      ObjectMapper mapper,
      MeterRegistry meters) {
    super(baseUrl, mapper, meters);
  }
}
