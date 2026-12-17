<?php

use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class {
	public function up(): void {
		Schema::create(config('world.migrations.countries.table_name', 'countries'), function (Blueprint $table) {
			$table->string('iso2', 2);
		});
		Schema::create(config('world.migrations.cities.table_name', 'cities'), function (Blueprint $table) {
			$table->string('name');
		});
	}
};
