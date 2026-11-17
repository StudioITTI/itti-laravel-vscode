<?php

use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class {
	public function up(): void {
		Schema::create('users', function (Blueprint $table) {
			$table->id();
			$table->string('name');
			$table->json('attrs')->nullable();
			$table->userstamps();
			$table->timestamps();
		});
	}
};
