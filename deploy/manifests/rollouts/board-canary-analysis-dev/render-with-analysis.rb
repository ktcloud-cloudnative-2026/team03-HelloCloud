#!/usr/bin/env ruby

require "yaml"

resources = YAML.load_stream($stdin.read).compact
analysis = YAML.load_file(File.join(__dir__, "analysis-template.yaml"))
name = analysis.fetch("metadata").fetch("name")
namespace = analysis.fetch("metadata").fetch("namespace")

rollouts = resources.select do |resource|
  resource["kind"] == "Rollout" &&
    resource.dig("metadata", "name") == "board-service-canary-test" &&
    resource.dig("metadata", "namespace") == namespace
end
abort "Expected exactly one dev board canary Rollout" unless rollouts.size == 1

if resources.any? { |resource| resource["kind"] == "AnalysisTemplate" }
  abort "Expected the unmodified board chart output without an AnalysisTemplate"
end

canary = rollouts.first.fetch("spec").fetch("strategy").fetch("canary")
steps = canary.fetch("steps")
expected = [10, 50, 100].flat_map do |weight|
  [{"setWeight" => weight}, {"pause" => {"duration" => "5m"}}]
end
abort "Unexpected board canary steps" unless steps == expected

canary["steps"] = steps.each_slice(2).flat_map do |weight, pause|
  [weight, pause, {"analysis" => {"templates" => [{"templateName" => name}]}}]
end

resources << analysis
resources.each { |resource| puts YAML.dump(resource) }
